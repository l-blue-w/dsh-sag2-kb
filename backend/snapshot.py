"""One-shot read-only snapshot of the SAG2 index.

Used by the plugin host as a fallback when the long-lived worker cannot be
started. Standard library only: prints one JSON line in the same shape as the
worker's `state` op.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import store  # noqa: E402


def main() -> int:
    home = Path(os.environ.get("SAG2_HOME", str(HERE))).resolve()
    result = store.index_summary(home, store.database_path(home))
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
