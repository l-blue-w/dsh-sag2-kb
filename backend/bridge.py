"""SAG2 engine bridge for the DSH plugin worker.

Everything the plugin does against the local index goes through the functions in
this module: searching, ingesting documents, deactivating documents or whole
libraries, listing state and reporting health. All functions return plain JSON
values; the worker wraps them into protocol frames.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import sqlite3
import sys
from pathlib import Path

import store

HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("SAG2_HOME", str(HERE))).resolve()
DB_PATH = store.database_path(HOME)
MODEL_DIR = Path(
    os.environ.get("SAG2_MODEL_DIR", str(HOME / "models" / "qwen3-reranker-0.6b"))
).expanduser()
CACHE_DIR = Path(os.environ.get("SAG2_CACHE_DIR", str(HOME / "cache"))).expanduser()
DEVICE = os.environ.get("SAG2_DEVICE", "auto").strip() or "auto"
try:
    BATCH_SIZE = int(os.environ.get("SAG2_BATCH_SIZE", "4"))
except ValueError:
    BATCH_SIZE = 4
DATA_SOURCE = "local"

# The engine scripts live in the runtime home when bootstrap put them there,
# otherwise in the copy shipped inside this package.
def _locate_vendor() -> Path:
    candidates = [
        HOME / "vendor" / "sag2" / "scripts",
        HERE / "vendor" / "sag2" / "scripts",
    ]
    for candidate in candidates:
        if (candidate / "sag2.py").is_file():
            return candidate
    return candidates[0]


VENDOR_DIR = _locate_vendor()
if str(VENDOR_DIR) not in sys.path:
    sys.path.insert(0, str(VENDOR_DIR))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

# These imports need VENDOR_DIR on sys.path first.
from zleap.sag2 import (  # noqa: E402
    DataEngine,
    EngineConfig,
    RelationalConfig,
    SearchOptions,
    SearchRequest,
    SearchScope,
)

TEXT_SUFFIXES = {".md", ".markdown", ".txt", ".rst"}
CONVERT_SUFFIXES = {".pdf", ".docx", ".xlsx", ".xls", ".pptx", ".csv"}
SUPPORTED_SUFFIXES = TEXT_SUFFIXES | CONVERT_SUFFIXES


class RerankerHolder:
    """Creates the Qwen reranker the first time a search needs it."""

    def __init__(self) -> None:
        self._scorer = None
        self._lock: asyncio.Lock | None = None

    @property
    def loaded(self) -> bool:
        return self._scorer is not None

    async def get(self):
        if self._scorer is not None:
            return self._scorer
        if self._lock is None:
            self._lock = asyncio.Lock()
        async with self._lock:
            if self._scorer is None:
                from local_reranker import LocalReranker, LocalScorer

                def build():
                    ranking_model = LocalReranker(
                        str(MODEL_DIR), "qwen", "transformers", DEVICE, BATCH_SIZE
                    )
                    return LocalScorer(ranking_model, CACHE_DIR / "responses")

                self._scorer = await asyncio.to_thread(build)
        return self._scorer

    async def score(self, query, candidates, evidence):
        inner = await self.get()
        return await inner.score(query, candidates, evidence)


SCORER = RerankerHolder()
_ENGINE = None
_ENGINE_LOCK: asyncio.Lock | None = None


async def get_engine():
    global _ENGINE, _ENGINE_LOCK
    if _ENGINE is not None:
        return _ENGINE
    if _ENGINE_LOCK is None:
        _ENGINE_LOCK = asyncio.Lock()
    async with _ENGINE_LOCK:
        if _ENGINE is None:
            DB_PATH.parent.mkdir(parents=True, exist_ok=True)
            config = EngineConfig(relational=RelationalConfig(path=str(DB_PATH)))
            engine = DataEngine(config, data_source_id=DATA_SOURCE, scorer=SCORER)
            await engine.start()
            _ENGINE = engine
    return _ENGINE


async def shutdown() -> None:
    engine = _ENGINE
    if engine is not None:
        for closer in ("aclose", "close"):
            fn = getattr(engine, closer, None)
            if fn is None:
                continue
            try:
                outcome = fn()
                if asyncio.iscoroutine(outcome):
                    await outcome
            except Exception:  # noqa: BLE001 - best effort on process exit
                pass
            break


def source_id_for(library: str, title: str) -> str:
    digest = hashlib.sha1(title.encode("utf-8")).hexdigest()[:12]
    return f"{library}/{digest}"


def read_document(path: Path) -> tuple[str, str]:
    """Read a text file directly, or convert a document with markitdown."""
    suffix = path.suffix.lower()
    if suffix in TEXT_SUFFIXES:
        return path.read_text(encoding="utf-8", errors="replace"), "utf-8"
    if suffix not in CONVERT_SUFFIXES:
        raise ValueError(f"unsupported file type: {suffix or path.name}")
    from markitdown import MarkItDown

    result = MarkItDown().convert(str(path))
    text = getattr(result, "text_content", None)
    if not isinstance(text, str) or not text.strip():
        raise ValueError(f"markitdown produced no text for {path.name}")
    return text, "markitdown " + suffix.lstrip(".")


def _source_descriptor(library: str, title: str) -> dict:
    return {
        "source_type": "text",
        "title": title,
        "creator_id": library,
        "source_id": source_id_for(library, title),
    }


def _is_replacing(library: str, title: str) -> bool:
    owner = store.find_owner(DB_PATH, source_id_for(library, title))
    return owner is not None


def _plain(value) -> str:
    return "" if value is None else str(value)


# ---------------------------------------------------------------------------
# Operations (one function per worker op)
# ---------------------------------------------------------------------------


async def op_state(args: dict) -> dict:
    return await asyncio.to_thread(store.index_summary, HOME, DB_PATH)


async def op_libraries(args: dict) -> dict:
    counts = await asyncio.to_thread(store.library_counts, HOME, DB_PATH)
    return {
        "libraries": [
            {"name": name, "documents": number}
            for name, number in sorted(counts.items(), key=lambda kv: kv[0].lower())
        ]
    }


async def op_stats(args: dict) -> dict:
    engine = await get_engine()
    health = await engine.health()
    health_text = health.model_dump() if hasattr(health, "model_dump") else health
    counts = await asyncio.to_thread(store.library_counts, HOME, DB_PATH)
    return {
        "db": str(DB_PATH),
        "model_dir": str(MODEL_DIR),
        "model_loaded": SCORER.loaded,
        "health": health_text,
        "libraries": counts,
    }


async def op_search(args: dict) -> dict:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ValueError("query is required")

    raw_libraries = args.get("libraries")
    libraries: list[str] | None = None
    if isinstance(raw_libraries, list):
        libraries = [str(item) for item in raw_libraries]

    top_k = max(1, min(int(args.get("top_k") or 8), 50))
    max_hops_raw = args.get("max_hops")
    max_hops = 2 if max_hops_raw is None else int(max_hops_raw)
    max_hops = max(0, min(max_hops, 2))
    candidate_k = max(top_k, min(int(args.get("candidate_k") or 30), 200))

    if libraries is not None and len(libraries) == 0:
        return {
            "query": query,
            "libraries": [],
            "count": 0,
            "hits": [],
            "elapsed_ms": 0.0,
        }

    engine = await get_engine()
    scope = SearchScope(
        data_source_ids=(DATA_SOURCE,),
        creator_ids=tuple(libraries) if libraries is not None else None,
    )
    request = SearchRequest(
        query=query,
        scope=scope,
        options=SearchOptions(
            top_k=top_k, max_hops=max_hops, candidate_k=candidate_k
        ),
    )
    result = await engine.search(request)
    hits = []
    for hit in getattr(result, "hits", []) or []:
        meta = getattr(hit, "metadata", None) or {}
        hits.append({
            "title": getattr(hit, "title", ""),
            "library": meta.get("library") or (_plain(getattr(hit, "source_id", "")).split("/")[0]),
            "source_id": getattr(hit, "source_id", ""),
            "heading": getattr(hit, "heading", None),
            "score": round(float(getattr(hit, "score", 0.0) or 0.0), 4),
            "hop": getattr(hit, "hop", None),
            "content": getattr(hit, "content", ""),
        })
    return {
        "query": query,
        "libraries": libraries,
        "count": len(hits),
        "hits": hits,
        "elapsed_ms": round(float(getattr(result, "elapsed_ms", 0.0) or 0.0), 1),
    }


async def op_ingest(args: dict) -> dict:
    text = args.get("text")
    if not isinstance(text, str) or text == "":
        raise ValueError("text is required")
    title = str(args.get("title") or "").strip()
    if not title:
        raise ValueError("title is required")
    library = (_plain(args.get("library")).strip()) or "default"

    replaced = await asyncio.to_thread(_is_replacing, library, title)
    engine = await get_engine()
    ref = await engine.ingest(text, descriptor=_source_descriptor(library, title))
    return {
        "source_id": getattr(ref, "source_id", "") or source_id_for(library, title),
        "library": library,
        "title": title,
        "chunks": len(getattr(ref, "chunk_ids", []) or []),
        "version_id": getattr(ref, "version_id", None),
        "replaced": replaced,
    }


async def op_ingest_file(args: dict) -> dict:
    raw_path = str(args.get("path") or "").strip()
    if not raw_path:
        raise ValueError("path is required")
    file_path = Path(raw_path).expanduser().resolve()
    if not file_path.is_file():
        return {"error": f"file not found: {file_path}"}

    library = str(args.get("library") or "").strip() or (file_path.parent.name or "default")
    title = str(args.get("title") or "").strip() or file_path.stem
    try:
        text, converter = await asyncio.to_thread(read_document, file_path)
    except Exception as exc:  # noqa: BLE001 - reported to the caller as data
        return {"error": f"{type(exc).__name__}: {exc}", "file": str(file_path)}

    replaced = await asyncio.to_thread(_is_replacing, library, title)
    engine = await get_engine()
    ref = await engine.ingest(text, descriptor=_source_descriptor(library, title))
    return {
        "source_id": getattr(ref, "source_id", "") or source_id_for(library, title),
        "library": library,
        "title": title,
        "chunks": len(getattr(ref, "chunk_ids", []) or []),
        "converter": converter,
        "replaced": replaced,
    }


async def op_import_dir(args: dict) -> dict:
    raw_directory = str(args.get("directory") or "").strip()
    if not raw_directory:
        raise ValueError("directory is required")
    root = Path(raw_directory).expanduser().resolve()
    if not root.is_dir():
        return {"error": f"directory not found: {root}"}

    fixed_library = str(args.get("library") or "").strip()
    files = sorted(
        path
        for path in root.rglob("*")
        if path.is_file() and path.suffix.lower() in SUPPORTED_SUFFIXES
    )
    imported: list[dict] = []
    errors: list[dict] = []
    engine = await get_engine()
    for path in files:
        relative = path.relative_to(root)
        library = fixed_library or (
            relative.parts[0] if len(relative.parts) > 1 else (root.name or "default")
        )
        try:
            text, converter = await asyncio.to_thread(read_document, path)
            replaced = await asyncio.to_thread(_is_replacing, library, path.stem)
            ref = await engine.ingest(
                text, descriptor=_source_descriptor(library, path.stem)
            )
            imported.append({
                "file": str(relative),
                "library": library,
                "chunks": len(getattr(ref, "chunk_ids", []) or []),
                "converter": converter,
                "replaced": replaced,
            })
        except Exception as exc:  # noqa: BLE001 - per-file error, keep going
            errors.append({"file": str(relative), "error": f"{type(exc).__name__}: {exc}"})
    return {"imported": imported, "errors": errors, "total": len(imported)}


async def op_delete_document(args: dict) -> dict:
    library = str(args.get("library") or "").strip()
    if not library:
        raise ValueError("缺少分区名")
    source_id = str(args.get("sourceId") or args.get("source_id") or "").strip()
    if not source_id:
        raise ValueError("缺少 sourceId")

    owner = await asyncio.to_thread(store.find_owner, DB_PATH, source_id)
    if owner is None:
        raise ValueError("文档不存在或已被删除")
    if owner != library:
        raise ValueError("文档不属于分区「" + library + "」")

    engine = await get_engine()
    outcome = await engine.delete_source(data_source_id=DATA_SOURCE, source_id=source_id)
    if isinstance(outcome, bool):
        deleted = 1 if outcome else 0
    elif isinstance(outcome, int):
        deleted = outcome
    else:
        deleted = 1 if outcome is not None else 0
    if deleted <= 0:
        raise ValueError("文档不存在或已被删除")
    return {"deleted": deleted, "library": library, "sourceId": source_id}


async def op_delete_library(args: dict) -> dict:
    library = str(args.get("library") or "").strip()
    if not library:
        raise ValueError("缺少分区名")
    ids = await asyncio.to_thread(store.active_source_ids, DB_PATH, library)
    if not ids:
        return {"deleted": 0, "library": library}
    engine = await get_engine()
    removed = 0
    for source_id in ids:
        outcome = await engine.delete_source(data_source_id=DATA_SOURCE, source_id=source_id)
        if isinstance(outcome, bool):
            removed += 1 if outcome else 0
        elif isinstance(outcome, int):
            removed += outcome
        else:
            removed += 1 if outcome is not None else 0
    return {"deleted": removed, "library": library}


OPS = {
    "state": op_state,
    "libraries": op_libraries,
    "stats": op_stats,
    "search": op_search,
    "ingest": op_ingest,
    "ingest_file": op_ingest_file,
    "import_dir": op_import_dir,
    "delete_document": op_delete_document,
    "delete_library": op_delete_library,
}


async def dispatch(op: str, args: dict) -> dict:
    handler = OPS.get(op)
    if handler is None:
        raise ValueError(f"unknown op: {op}")
    return await handler(args or {})
