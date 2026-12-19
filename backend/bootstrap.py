#!/usr/bin/env python3
"""Prepare the local SAG2 runtime that the dsh-sag2-manager plugin drives.

What it sets up under <home> (default: %LOCALAPPDATA%/dsh-sag2-manager on
Windows, ~/.local/share/dsh-sag2-manager elsewhere):

    .venv/                        Python 3.11+ virtual environment
    models/qwen3-reranker-0.6b/   Qwen3-Reranker-0.6B weights (~1.1 GB)
    vendor/sag2/                  copy of the bundled third-party SAG2 scripts
    data/                         sag.db + libraries.json + sessions.json (created later)

Examples:
    python backend/bootstrap.py                 # CPU wheels; asks the network once
    python backend/bootstrap.py --cuda cu129    # CUDA build of torch first
    python backend/bootstrap.py --check         # report only, change nothing
    python backend/bootstrap.py --home D:/sag2  # choose the runtime directory
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REQUIREMENTS = HERE / "requirements.txt"
VENDOR_SOURCE = HERE / "vendor" / "sag2"
MODEL_REPO = "Qwen/Qwen3-Reranker-0.6B"
MODEL_DIR_NAME = "qwen3-reranker-0.6b"
MIN_PYTHON = (3, 11)


def default_home() -> Path:
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "dsh-sag2-manager"
    return Path.home() / ".local" / "share" / "dsh-sag2-manager"


def venv_python(home: Path) -> Path:
    if os.name == "nt":
        return home / ".venv" / "Scripts" / "python.exe"
    return home / ".venv" / "bin" / "python"


def run(command: list[str], **kwargs) -> int:
    print("+ " + " ".join(str(part) for part in command), flush=True)
    return subprocess.run(command, **kwargs).returncode


def model_ready(folder: Path) -> bool:
    if not (folder / "config.json").is_file():
        return False
    return any(p.suffix in {".safetensors", ".bin"} and p.stat().st_size > 0
               for p in folder.iterdir() if p.is_file())


def report(home: Path) -> bool:
    pyp = venv_python(home)
    model = home / "models" / MODEL_DIR_NAME
    checks = [
        ("Python >= 3.11", sys.version_info[:2] >= MIN_PYTHON),
        (f"virtualenv {pyp}", pyp.is_file()),
        (f"model folder {model}", model_ready(model)),
        (f"third-party scripts {home / 'vendor' / 'sag2' / 'scripts'}", (home / "vendor" / "sag2" / "scripts" / "sag2.py").is_file()),
    ]
    print(f"runtime home: {home}")
    ok = True
    for label, good in checks:
        print(("  [ok]   " if good else "  [MISS] ") + label)
        ok = ok and good
    if pyp.is_file():
        probe = (
            "import importlib.metadata as m\n"
            "mods = ['zleap-sag2', 'markitdown', 'torch', 'transformers', 'accelerate', 'safetensors']\n"
            "for name in mods:\n"
            "    try: print('  ' + name + ' ' + m.version(name))\n"
            "    except Exception as e: print('  ' + name + ' MISSING: ' + str(e))\n"
            "import torch, transformers, markitdown\n"
            "from zleap.sag2 import DataEngine\n"
            "print('  imports ok; cuda=' + str(torch.cuda.is_available()))\n"
        )
        code = run([str(pyp), "-c", probe])
        ok = ok and code == 0
    return ok


def copy_vendor(home: Path) -> None:
    target = home / "vendor" / "sag2"
    if not VENDOR_SOURCE.is_dir():
        print("no bundled vendor folder found; skipping copy")
        return
    if target.exists():
        print(f"vendor already present: {target}")
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(VENDOR_SOURCE, target)
    print(f"copied third-party scripts to {target}")


def download_model(pyp: Path, model: Path) -> bool:
    model.mkdir(parents=True, exist_ok=True)
    snippet = (
        "from huggingface_hub import snapshot_download\n"
        f"print(snapshot_download(repo_id={MODEL_REPO!r}, local_dir={str(model)!r}))\n"
    )
    print("downloading Qwen3-Reranker-0.6B (~1.1 GB) from Hugging Face ...", flush=True)
    code = run([str(pyp), "-c", snippet])
    if code != 0 or not model_ready(model):
        print(
            "\nDownload failed. Options:\n"
            "  * try a mirror:  set HF_ENDPOINT=https://hf-mirror.com  and run bootstrap.py again\n"
            "  * or use ModelScope:  <venv python> -m pip install modelscope\n"
            f"    then:  <venv python> -m modelscope download --model {MODEL_REPO} --local_dir \"{model}\"\n"
        )
        return False
    return True


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Prepare the local SAG2 runtime")
    parser.add_argument("--home", default=os.environ.get("SAG2_HOME") or str(default_home()),
                        help="runtime directory (default: platform user-data dir)")
    parser.add_argument("--cuda", metavar="TAG", help="install CUDA torch first, e.g. cu129")
    parser.add_argument("--check", action="store_true", help="report only; change nothing")
    parser.add_argument("--skip-deps", action="store_true", help="do not create/install the venv")
    parser.add_argument("--skip-model", action="store_true", help="do not download the model")
    parser.add_argument("--skip-verify", action="store_true", help="skip the import probe")
    args = parser.parse_args(argv)
    home = Path(args.home).expanduser().resolve()

    if sys.version_info[:2] < MIN_PYTHON:
        print(f"Python {MIN_PYTHON[0]}.{MIN_PYTHON[1]}+ is required (you have {sys.version.split()[0]})")
        return 2
    if args.check:
        return 0 if report(home) else 1

    print(f"runtime home: {home}")
    for folder in (home / "data", home / "models"):
        folder.mkdir(parents=True, exist_ok=True)

    pyp = venv_python(home)
    if not args.skip_deps:
        if not pyp.is_file():
            code = run([sys.executable, "-m", "venv", str(home / ".venv")])
            if code != 0:
                print("could not create the virtual environment")
                return 1
        if args.cuda:
            code = run([str(pyp), "-m", "pip", "install", "--upgrade", "torch",
                        "--index-url", f"https://download.pytorch.org/whl/{args.cuda}"])
            if code != 0:
                print("CUDA torch install failed; continuing with the requirements step")
        code = run([str(pyp), "-m", "pip", "install", "-r", str(REQUIREMENTS)])
        if code != 0:
            print("dependency installation failed")
            return 1

    copy_vendor(home)

    model = home / "models" / MODEL_DIR_NAME
    if not args.skip_model and not model_ready(model):
        if not pyp.is_file():
            print(f"venv python not found: {pyp}")
            return 1
        if not download_model(pyp, model):
            return 1
    elif model_ready(model):
        print(f"model already present: {model}")

    if args.skip_verify:
        return 0
    return 0 if report(home) else 1


if __name__ == "__main__":
    raise SystemExit(main())
