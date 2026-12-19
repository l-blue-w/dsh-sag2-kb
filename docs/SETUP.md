# 配置与运行细节

本文补充 [README](../README.md) 里没展开的部分：运行时搭建、探测顺序、数据格式、内部协议、排障。

## 1. 运行时目录

`backend/bootstrap.py` 会在 `<home>` 下创建：

```
<home>/
  .venv/                          Python 虚拟环境（Windows 为 .venv\Scripts\python.exe）
  models/qwen3-reranker-0.6b/     Qwen3-Reranker-0.6B（config.json + 权重）
  vendor/sag2/                    从包内复制的第三方 SAG2 脚本（Zleap Team, MIT）
  data/sag.db                     SAG2 的 SQLite 索引
  data/libraries.json             插件：空分区登记 {version:1, libraries:[names]}
  data/sessions.json              插件：会话选择 {version:1, sessions:{<id>:[names]}}
  cache/                          重排模型缓存
```

默认 home：

- Windows：`%LOCALAPPDATA%\dsh-sag2-manager`
- macOS / Linux：`~/.local/share/dsh-sag2-manager`

用 `--home <dir>` 可改。插件在 `README`「插件如何找到运行时」列出的顺序里探测，
第一个有 `.venv` Python 的目录生效；`config.sag2Home` 一旦设置就只认它。

## 2. bootstrap 的选项

```
python backend/bootstrap.py [--home DIR] [--cuda cu129] [--check]
                            [--skip-deps] [--skip-model] [--skip-verify]
```

- 无参数：建 venv（如不存在）→ `pip install -r backend/requirements.txt` → 复制 vendor →
  若模型不完整则用 Hugging Face 下载（`huggingface_hub.snapshot_download`）→ 导入自检。
- `--cuda cu129`：先从 `https://download.pytorch.org/whl/cu129` 装 CUDA 版 torch，再装其余依赖。
- `--check`：只打印体检结果（Python 版本、venv、模型、vendor、各包版本与导入），退出码 0=全部齐全。
- `--skip-deps` / `--skip-model` / `--skip-verify`：跳过对应阶段。
- 模型下载可能慢或被墙：设置 `HF_ENDPOINT=https://hf-mirror.com` 重跑；或者用 ModelScope 把
  `Qwen/Qwen3-Reranker-0.6B` 下载到 `<home>/models/qwen3-reranker-0.6b/`。

**模型是必须的**：Qwen3-Reranker-0.6B（约 1.1 GB）。SAG2 不需要 Embedding 模型、不需要向量库。
首次检索时才加载模型到内存；之后同一 worker 进程复用。

## 3. 环境变量

| 变量 | 默认 | 含义 |
| --- | --- | --- |
| `SAG2_HOME` | 插件包目录（仅 worker 内） | 运行时根；插件探测顺序中排第 2 |
| `SAG2_DB` | `<home>/data/sag.db` | SQLite 索引路径 |
| `SAG2_MODEL_DIR` | `<home>/models/qwen3-reranker-0.6b` | 重排模型目录 |
| `SAG2_CACHE_DIR` | `<home>/cache` | 重排分数缓存 |
| `SAG2_DEVICE` | `auto` | `cpu` / `cuda` / `auto` |
| `SAG2_BATCH_SIZE` | `4` | 重排批大小 |

这些变量要让 **DSH 进程**带上才会传给 worker。`SAG2_HOME` 只在插件没有 `config.sag2Home` 时参与探测。

## 4. 插件配置

profile 的 `cordis.patch.yml` 中给插件行加：

```yaml
- id: sag2-manager
  name: dsh-sag2-manager
  config:
    sag2Home: 'C:\sag2'
```

## 5. 数据格式

- **分区**：SAG2 source descriptor 的 `creator_id` 字段。`source_id = <library>/<sha1(title)[:12]>`；
  同一分区同名文档复用同一 `source_id`，再次导入即替换（新 `active_version`，旧版本不再激活）。
- **软删除**：`sag2_sources.active_version` 被置空；`sag2_chunks` 的行保留，所以数据库文件不会变小。
- **`data/libraries.json`**：`{"version":1,"libraries":["分区名", ...]}`。保存尚无文档的空分区；创建/删除分区时改写（临时文件 + 原子 rename）。
- **`data/sessions.json`**：`{"version":1,"sessions":{"session-id":["分区名", ...]}}`。
  没有记录 = 继承全部；`[]` = 这个会话什么都不搜。最多保留 500 条，超出按插入顺序淘汰最旧的。
- 分区名限制：不能包含 `/` `\` NUL，最多 80 个字符，不能是 `.` 或 `..`。

## 6. Worker 协议

Host 用 `spawn(python, ['-X', 'utf8', 'backend/worker.py'])` 启动一个常驻进程（`cwd=<home>`，
环境带 `SAG2_HOME=<home>`、`PYTHONUTF8=1`、`PYTHONIOENCODING=utf-8`、`HF_HUB_OFFLINE=1`）。

stdin 每行一个请求：

```json
{"id": 1, "op": "search", "args": {"query": "...", "libraries": ["default"], "top_k": 8, "max_hops": 2, "candidate_k": 30}}
```

stdout 每行一个回复：

```json
{"id": 1, "ok": true, "result": {...}}
{"id": 1, "ok": false, "error": "..."}
```

- ops：`state`、`libraries`、`stats`、`search`、`ingest`、`ingest_file`、`import_dir`、`delete_document`、`delete_library`。
- 变更类 op（ingest / ingest_file / import_dir / delete_*）用一个 asyncio.Lock 串行；其余可并发。
- 引擎打印的东西都重定向到 stderr；stdout 只有协议帧。
- Windows 上，首次 `import torch` 若与另一个阻塞在 stdin 的线程同时发生会死锁：所以 `worker.py`
  在开始读 stdin 之前先在主线程导入 `torch`、`transformers`。事件循环跑在后台线程。
- 请求超时由 Host 控制（state 60 s，search 300 s，import_dir 600 s，其它见 `lib/index.js`）；
  超时只是 Host 不再等待，worker 里的任务可能仍会跑完。
- `state` 失败（worker 起不来/退出）时，Host 回退为执行 `backend/snapshot.py`（纯 stdlib 只读 SQLite，输出同样的 JSON）。下一次其它操作会尝试重新起 worker。

## 7. Host 路由

| 方法 | 路径 | 请求 | 响应 |
| --- | --- | --- | --- |
| GET | `/sag2-manager/state` | — | `{ok,dbPath,libraries:[{name,documents,chunks}],documents:[{sourceId,title,library,chunks}]}` |
| POST | `/sag2-manager/import?library=&name=` | 文件原始字节（application/octet-stream） | `{ok,library,title,chunks,converter,sourceId,replaced}` |
| POST | `/sag2-manager/libraries` | `{name}` | `{ok,name,created}` |
| POST | `/sag2-manager/libraries/delete` | `{name}` | `{ok,library,deleted}` |
| POST | `/sag2-manager/documents/delete` | `{library,sourceId}` | `{ok,deleted,library,sourceId}` |
| GET | `/sag2-manager/session?sessionId=` | — | `{ok,libraries,selected,inherited}` |
| POST | `/sag2-manager/session` | `{sessionId,libraries:[names]}` | `{ok,selected,inherited:false}` |

错误统一 `{ok:false,error}`；用户输入/校验问题 HTTP 400，服务器问题 500。路由走 DSH 默认登录态。
`/session` 的 `libraries` 只保留当前存在的分区名；空数组是合法选择。

## 8. 排障

| 现象 | 处理 |
| --- | --- |
| 页面报 `找不到本地 SAG2 的 Python：…（已尝试：…）` | 运行 `python backend/bootstrap.py` 或设置 `config.sag2Home` / `SAG2_HOME`；报错列出全部尝试过的路径 |
| 首次检索慢或超时 | 首次要加载 0.6B 模型；CPU 上更慢。看机器是否内存吃紧；可调 `SAG2_BATCH_SIZE`、`SAG2_DEVICE=cpu` |
| `SAG2 后端已退出（退出码 1）` | 看消息末尾 stderr 提示。常见：venv 里缺包 → 在 runtime 里 `<venv python> -m pip install -r backend/requirements.txt`；`torch` 未装 / CUDA 不匹配 |
| `.pdf` 导入报 `markitdown produced no text` | 扫描版 PDF 没有文字层，不支持 |
| `.pptx` / `.xls` 报缺模块 | `markitdown` 的 extras 没装：`<venv python> -m pip install -r backend/requirements.txt` |
| 设置里没有「SAG2 知识库」 | 确认 profile 的 `dsh.profile.bundles` 含 `dsh-sag2-manager`，并完全退出 DSH（含托盘）后重启；改完插件文件后也一样要重启 |
| worker 起不来但页面正常 | state 已回退到 `backend/snapshot.py`；其它操作仍需要 worker，查 Python 路径/依赖 |
| 想换模型/数据库位置 | 设 `SAG2_MODEL_DIR` / `SAG2_DB`（DSH 进程环境），或把权重放进 `<home>/models/qwen3-reranker-0.6b` |

## 9. 更新、备份与卸载

- 更新插件：`dsh plugin --profile <profile> remove dsh-sag2-manager` 再 `add github:liuwei1019/dsh-sag2-manager`，重启。
- 备份：整个 `<home>/data/`（`sag.db`、`libraries.json`、`sessions.json`）。
- 卸载插件不会删运行时/模型/数据；不需要时自己删 `<home>`。
