# Third-party notices

This plugin is MIT licensed (see [LICENSE](./LICENSE)). It depends on, and in one
case bundles, the following third-party work. None of it is authored by this
project's author.

## Bundled source

| Component | Where | License | Copyright |
| --- | --- | --- | --- |
| SAG-Benchmark retrieval scripts (`sag2.py`, `chunking.py`, `local_reranker.py`, `model_api.py`, `sag2_rank.py`, `search_local.py`) | [`backend/vendor/sag2/`](./backend/vendor/sag2/) | MIT | Copyright (c) 2026 Zleap Team — upstream [`Zleap-AI/SAG-Benchmark`](https://github.com/Zleap-AI/SAG-Benchmark). The upstream `LICENSE` file sits next to the scripts. |

## Runtime dependencies

Installed by `backend/bootstrap.py` into the runtime's `.venv`; not committed to
this repository.

| Package | Tested version | License |
| --- | --- | --- |
| `zleap-sag2` | 0.4.0 | MIT |
| `markitdown[pdf,docx,xlsx,xls,pptx]` | 0.1.10 | MIT |
| `torch` | >=2.6,<3 | BSD-3-Clause |
| `transformers` | 5.27.1 | Apache-2.0 |
| `accelerate` | 1.16.0 | Apache-2.0 |
| `safetensors` | 0.8.0 | Apache-2.0 |

## Model weights

`Qwen/Qwen3-Reranker-0.6B` (about 1.1 GB) is downloaded from Hugging Face by
`backend/bootstrap.py` into `<runtime>/models/qwen3-reranker-0.6b/`. It is not
part of this repository. Its licence is stated on the model card at
<https://huggingface.co/Qwen/Qwen3-Reranker-0.6B>.

## Runtime platform

The plugin runs inside DeepSeek Harness (`@deepseek-ai/*` packages), which is
provided by the DSH installation and is not redistributed here.
