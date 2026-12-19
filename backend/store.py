"""Read-only helpers over the SAG2 SQLite index and the plugin's JSON registries.

This module deliberately depends on the standard library only: the host can run
`snapshot.py` (which imports this file) as a lightweight fallback when the
long-lived worker process is not available.
"""
from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path


def database_path(home: Path) -> Path:
    """Path of the SQLite index (`SAG2_DB` overrides `<home>/data/sag.db`)."""
    raw = os.environ.get("SAG2_DB", "").strip()
    if raw:
        return Path(raw).expanduser()
    return home / "data" / "sag.db"


def _ro(db: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def read_registry(home: Path) -> list[str]:
    """Names in `<home>/data/libraries.json`; never raises."""
    try:
        data = json.loads((home / "data" / "libraries.json").read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001 - a missing or damaged registry means "none"
        return []
    names = data.get("libraries") if isinstance(data, dict) else None
    if not isinstance(names, list):
        return []
    seen: dict[str, None] = {}
    for item in names:
        if isinstance(item, str) and item.strip():
            seen.setdefault(item.strip(), None)
    return list(seen)


def library_counts(home: Path, db: Path) -> dict[str, int]:
    """Document count per library: registry names (0) merged with active sources."""
    counts: dict[str, int] = {}
    for name in read_registry(home):
        counts[name] = 0
    if not db.exists():
        return counts
    try:
        conn = _ro(db)
        try:
            for (raw,) in conn.execute(
                "select descriptor from sag2_sources where active_version is not null"
            ):
                library = "default"
                try:
                    descriptor = json.loads(raw) if raw else {}
                    if isinstance(descriptor, dict) and descriptor.get("creator_id"):
                        library = str(descriptor["creator_id"])
                except Exception:  # noqa: BLE001 - keep counting under the default name
                    pass
                counts[library] = counts.get(library, 0) + 1
        finally:
            conn.close()
    except Exception:  # noqa: BLE001 - a damaged database is reported by the state op
        pass
    return counts


def index_summary(home: Path, db: Path) -> dict:
    """Shape: {ok, dbPath, libraries:[{name,documents,chunks}], documents:[...]}."""
    out: dict = {"ok": True, "dbPath": str(db), "libraries": [], "documents": []}
    if not db.exists():
        return out
    try:
        conn = _ro(db)
        try:
            rows = conn.execute(
                "select id, descriptor, active_version from sag2_sources"
            ).fetchall()
            per_version: dict = {}
            for row in rows:
                vid = row["active_version"]
                if vid is None:
                    continue
                if vid not in per_version:
                    per_version[vid] = conn.execute(
                        "select count(*) from sag2_chunks where version_id = ?", (vid,)
                    ).fetchone()[0]
            totals: dict[str, dict] = {}
            documents = []
            for row in rows:
                vid = row["active_version"]
                if vid is None:
                    continue  # deleted documents are rows with a cleared active_version
                try:
                    descriptor = json.loads(row["descriptor"]) if row["descriptor"] else {}
                except Exception:  # noqa: BLE001
                    descriptor = {}
                if not isinstance(descriptor, dict):
                    descriptor = {}
                library = str(descriptor.get("creator_id") or "default")
                title = str(descriptor.get("title") or "")
                n = int(per_version.get(vid, 0))
                bucket = totals.setdefault(library, {"name": library, "documents": 0, "chunks": 0})
                bucket["documents"] += 1
                bucket["chunks"] += n
                documents.append({
                    "sourceId": str(descriptor.get("source_id") or row["id"]),
                    "title": title,
                    "library": library,
                    "chunks": n,
                })
            out["libraries"] = sorted(totals.values(), key=lambda b: str(b["name"]).lower())
            out["documents"] = sorted(
                documents, key=lambda d: (str(d["library"]).lower(), str(d["title"]).lower())
            )
        finally:
            conn.close()
    except Exception as exc:  # noqa: BLE001 - handed back to the caller as data
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}", "dbPath": str(db)}
    return out


def active_source_ids(db: Path, library: str) -> list[str]:
    """source_id values of active documents attributed to one library."""
    if not db.exists():
        return []
    try:
        conn = _ro(db)
    except Exception:  # noqa: BLE001
        return []
    ids: list[str] = []
    try:
        for (raw,) in conn.execute(
            "select descriptor from sag2_sources where active_version is not null"
        ):
            try:
                descriptor = json.loads(raw) if raw else {}
            except Exception:  # noqa: BLE001
                continue
            if not isinstance(descriptor, dict):
                continue
            if str(descriptor.get("creator_id") or "default") != library:
                continue
            source_id = descriptor.get("source_id")
            if isinstance(source_id, str) and source_id:
                ids.append(source_id)
    finally:
        conn.close()
    return ids


def find_owner(db: Path, source_id: str) -> str | None:
    """Library of the active document with this source_id, or None."""
    if not db.exists():
        return None
    try:
        conn = _ro(db)
    except Exception:  # noqa: BLE001
        return None
    try:
        for (raw,) in conn.execute(
            "select descriptor from sag2_sources where active_version is not null"
        ):
            try:
                descriptor = json.loads(raw) if raw else {}
            except Exception:  # noqa: BLE001
                continue
            if isinstance(descriptor, dict) and descriptor.get("source_id") == source_id:
                return str(descriptor.get("creator_id") or "default")
        return None
    finally:
        conn.close()
