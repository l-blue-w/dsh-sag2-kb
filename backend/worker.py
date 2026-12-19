"""Long-lived JSON-lines worker process for the SAG2 engine.

The plugin host writes one JSON object per line on stdin:
    {"id": 1, "op": "search", "args": {...}}
The worker writes exactly one JSON line per request on its original stdout:
    {"id": 1, "ok": true, "result": {...}}
    {"id": 1, "ok": false, "error": "..."}
Anything else the engine prints is redirected to stderr so stdout stays a clean
protocol channel.

Requests run on an asyncio event loop in a background thread. The main thread
does the blocking stdin reads; on Windows a thread blocked in stdin while
another thread imports torch can deadlock, so the heavy imports are done on the
main thread before the first read. Mutating ops are serialised with a lock;
read ops and searches may run alongside each other.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

# Keep the original stdout for protocol frames; engine prints go to stderr.
_PROTOCOL_OUT = sys.stdout
sys.stdout = sys.stderr
try:
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # noqa: BLE001
    pass

# Heavy imports on the main thread before stdin is read (see module docstring).
for _heavy in ("torch", "transformers"):
    try:
        __import__(_heavy)
    except Exception:  # noqa: BLE001 - a CPU-only install may lack one; engine reports it
        pass

import bridge  # noqa: E402  (needs HERE on sys.path first)

MUTATING_OPS = frozenset({
    "ingest",
    "ingest_file",
    "import_dir",
    "delete_document",
    "delete_library",
})

_output_lock = threading.Lock()
_mutation_lock: asyncio.Lock | None = None


def _emit(frame: dict) -> None:
    data = json.dumps(frame, ensure_ascii=False, default=str) + "\n"
    with _output_lock:
        _PROTOCOL_OUT.write(data)
        _PROTOCOL_OUT.flush()


async def _serve(message: dict) -> None:
    request_id = message.get("id")
    op = str(message.get("op") or "")
    args = message.get("args")
    if not isinstance(args, dict):
        args = {}
    try:
        if op in MUTATING_OPS:
            assert _mutation_lock is not None
            async with _mutation_lock:
                result = await bridge.dispatch(op, args)
        else:
            result = await bridge.dispatch(op, args)
        frame = {"id": request_id, "ok": True, "result": result}
    except ValueError as exc:
        frame = {"id": request_id, "ok": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - every engine failure becomes an error frame
        frame = {"id": request_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"}
    try:
        _emit(frame)
    except Exception:  # noqa: BLE001 - stdout is gone; nothing else to do
        pass


def _loop_entry(loop: asyncio.AbstractEventLoop) -> None:
    global _mutation_lock
    asyncio.set_event_loop(loop)
    _mutation_lock = asyncio.Lock()
    loop.run_forever()


def main() -> None:
    loop = asyncio.new_event_loop()
    loop_thread = threading.Thread(target=_loop_entry, args=(loop,), name="sag2-loop", daemon=True)
    loop_thread.start()

    awaiting = []
    while True:
        raw = sys.stdin.buffer.readline()
        if not raw:
            break
        text = raw.decode("utf-8", errors="replace").strip()
        if not text:
            continue
        try:
            message = json.loads(text)
        except ValueError:
            continue
        if not isinstance(message, dict):
            continue
        awaiting.append(asyncio.run_coroutine_threadsafe(_serve(message), loop))

    # EOF: let queued requests finish and answer before closing the engine.
    for future in awaiting:
        try:
            future.result(timeout=180)
        except Exception:  # noqa: BLE001 - already reported by _serve when it can
            pass
    try:
        asyncio.run_coroutine_threadsafe(bridge.shutdown(), loop).result(timeout=20)
    except Exception:  # noqa: BLE001 - best effort on exit
        pass
    loop.call_soon_threadsafe(loop.stop)
    loop_thread.join(timeout=5)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
