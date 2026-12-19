# Changelog

All notable changes to this project are documented in this file.

## [1.1.2] - 2026-12-19

### Changed

- Repository links, package metadata and the copyright line now use the GitHub account `l-blue-w`
  (the account was renamed on GitHub).

## [1.1.1] - 2026-12-19

### Changed

- Renamed the project to **dsh-sag2-kb**: package name, plugin entry id (`sag2-kb`), HTTP route prefix
  `/sag2-kb`, browser UI data attributes, tests, docs and install commands.
- GitHub repository is now `l-blue-w/dsh-sag2-kb` (GitHub redirects the previous URL).

## [1.1.0] - 2026-12-19

First release. The plugin layer is a new implementation: Host routes and tools (`lib/index.js`),
browser UI (`lib/client.js`), Python bridge/worker (`backend/`), bootstrap and tests.

### Features

- Settings section **SAG2 知识库** (`settings.section`, id `sag2-kb`): library chips with
  document/chunk counts, creating a library that persists in `<home>/data/libraries.json`, the
  document list for the selected library, drag-and-drop or multi-file picker import with per-file
  progress, and inline-confirmed deletion of a document or a library.
- Import supports `.md .markdown .txt .rst` directly and `.pdf .docx .xlsx .xls .pptx .csv` through
  markitdown. Files are streamed to a temporary directory first (200 MB cap). A same-title file in
  the same library replaces the previous document; the result reports `replaced` and the task row /
  notice says「已替换同名旧文档」.
- Session knowledge picker in the composer tool row (`conversation.input.left`, id
  `sag2-session-knowledge`): tick the libraries the current conversation searches; default is all,
  an empty selection means none. Stored in `<home>/data/sessions.json` (500 entries).
- Six Host tools: `sag2_search`, `sag2_ingest`, `sag2_ingest_file`, `sag2_import_dir`,
  `sag2_libraries`, `sag2_stats`. `sag2_search` follows the conversation selection unless `library`
  is passed and reports `libraries_used` / `scope_source`.
- Long-lived Python worker (`backend/worker.py`, JSON lines over stdio) shared by imports, tool calls
  and state reads; mutating operations are serialised. The read-only `state` op serves the page and
  the session picker; `backend/snapshot.py` is the lightweight fallback when the worker cannot start.
- Runtime detection: `config.sag2Home` (authoritative) → `SAG2_HOME` → bootstrap default directory →
  package `runtime/` → sibling candidates → `~/Harness-spaces/sag2`. A missing runtime is reported
  with every path tried.
- `backend/bootstrap.py`: sets up the Python runtime (virtualenv, `backend/requirements.txt`,
  Qwen3-Reranker-0.6B download, optional CUDA torch, import check, `--check` dry run, `--home`).
- UI with DSH theme tokens: dashed drop zone with drag highlight, task rows with spinner / check /
  warning icons, progress bars, pill tags, reduced-motion fallback.
- Market icon at `assets/icon-180.png`.

### Requirements

- DeepSeek Harness 0.3.x.
- Python 3.11+ and the local SAG2 runtime. The only model needed is Qwen3-Reranker-0.6B (about
  1.1 GB); no embedding model and no vector database.
