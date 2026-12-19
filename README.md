# dsh-sag2-manager

DeepSeek Harness 插件：用一个设置页管理**本地 SAG2 知识库**，在对话里按会话选择检索范围，并向模型提供六个 `sag2_*` 工具。

- **设置 → SAG2 知识库**：看分区（library）、文档数、分块数；新建 / 删除分区；把文件拖进虚线框（或点它选文件）导入；删除文档。
- **输入框左侧的「知识库」按钮**：勾选**本会话**要检索哪些分区（默认全部分区，全不选 = 本会话不检索知识库）。
- **六个 Host 工具**：`sag2_search`、`sag2_ingest`、`sag2_ingest_file`、`sag2_import_dir`、`sag2_libraries`、`sag2_stats`。
- 索引和模型都在本机：SAG2 用 SQLite FTS5 + BM25 找候选，再用重排模型判断证据，**完全离线检索**。

## 你需要准备什么

| 项目 | 要求 | 说明 |
| --- | --- | --- |
| DeepSeek Harness | `0.3.x` | Desktop 或 Web 均可 |
| Node.js | ≥ 22.19 | 通过 DSH 安装插件时用它自带的运行时即可 |
| Python | ≥ 3.11 | 仅用于搭建 SAG2 运行时（插件自己的脚本会创建虚拟环境） |
| **模型** | **Qwen3-Reranker-0.6B**（约 1.1 GB） | **唯一需要的模型。** SAG2 是 Embedding-Free 方案：**不需要** Embedding 模型，也**不需要**向量数据库；检索 = SQLite FTS5/BM25 候选 + 这个重排模型。纯 CPU 可运行；有 NVIDIA GPU 可用 `--cuda cu129` 装 CUDA 版 torch |
| 磁盘 | 首次搭建约 2.2 GB（模型 1.1 GB + CPU 版 venv 约 1.0 GB） | GPU 版 torch 更大；`data/sag.db` 随入库文档增长 |
| 内存 | 建议空闲 ≥ 4 GB | 首次检索时加载 0.6B 模型 |
| 网络 | 仅**搭建时**需要（下载依赖和模型） | 运行时完全离线；对话本身用你 DSH 里已配置的 LLM，与本插件无关 |

## 快速上手

```powershell
# ① 安装插件（先完全退出 DSH，含系统托盘）
dsh plugin --profile <profile> add github:liuwei1019/dsh-sag2-manager

# ② 搭建 SAG2 运行时（只需联网这一次：建 .venv、装依赖、下载模型 ~1.1 GB）
git clone https://github.com/liuwei1019/dsh-sag2-manager.git
cd dsh-sag2-manager
python backend/bootstrap.py

# ③ 如果用了 --home 把运行时装到别处，就在 profile 的 cordis.patch.yml 里
#    给 sag2-manager 行加 config.sag2Home: '<那个目录>'（默认位置会自动发现，无需配置）

# ④ 完全重启 DSH → 设置里出现「SAG2 知识库」→ 拖文件入库
#    然后在对话里说：用 SAG2 搜一下“你的问题”
```

`<profile>` 是你的 DSH profile 名：Desktop 默认是 `desktop`，Web / CLI 默认是 `web`。
不想用命令行，也可以在 DSH 界面操作：**Plugins（插件）→ Add plugin**，填
`github:liuwei1019/dsh-sag2-manager` 安装并启用。②③ 的先后顺序无所谓：插件每次请求都会重新探测运行时。

## 安装与运行环境

### 1. 安装插件

```powershell
# CLI（<profile> 用你的 profile 名，Desktop 一般是 desktop）
dsh plugin --profile <profile> add github:liuwei1019/dsh-sag2-manager

# 或从本地克隆安装
dsh plugin --profile <profile> add file:<你的本地克隆路径>
```

也可以在 DSH 的 **Plugins → Add plugin** 里填 `github:liuwei1019/dsh-sag2-manager`（Host 会先读 spec，确认后安装）。
插件是纯 JavaScript（无 npm 依赖、无构建脚本），数据面由 Python 运行时负责。

### 2. 搭建 SAG2 运行时

仓库有一个只依赖 Python 标准库的引导脚本 `backend/bootstrap.py`：

```powershell
python backend/bootstrap.py                 # 建 .venv + 装依赖 + 从 Hugging Face 下载模型 + 导入自检
python backend/bootstrap.py --cuda cu129    # 先装 CUDA 版 torch，再装其余依赖
python backend/bootstrap.py --check         # 只体检：已有什么、缺什么，不改动任何东西
python backend/bootstrap.py --home C:\sag2  # 把运行时装到指定目录
```

默认的运行时目录是平台用户数据目录：

- Windows：`%LOCALAPPDATA%\dsh-sag2-manager`
- macOS / Linux：`~/.local/share/dsh-sag2-manager`

<home> 的布局：

```
<home>/
  .venv/                         Python 3.11+ 虚拟环境（Windows: .venv\Scripts\python.exe）
  models/qwen3-reranker-0.6b/    Qwen3-Reranker-0.6B 权重
  vendor/sag2/                   第三方 SAG2 检索脚本（MIT，Zleap Team）
  data/sag.db                    SQLite 索引（首次入库时创建）
  data/libraries.json            空分区名登记（插件写）
  data/sessions.json             各会话的分区选择（插件写）
```

手动搭建也可以（`backend/requirements.txt` 就是依赖清单）：

```powershell
python -m venv <home>\.venv
<home>\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
# 可选 CUDA：<home>\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cu129
# 模型：从 Hugging Face 下载 Qwen/Qwen3-Reranker-0.6B 到 <home>\models\qwen3-reranker-0.6b
```

网络受限时可以让 bootstrap 走镜像：`$env:HF_ENDPOINT='https://hf-mirror.com'` 后再运行；
或者用 ModelScope 下载 `Qwen/Qwen3-Reranker-0.6B` 到模型目录。

### 3. 插件如何找到运行时

每次请求都会重新探测（先装 DSH 后装运行时也能用）；**取第一个 `.venv` Python 存在的目录**：

| 顺序 | 候选 |
| --- | --- |
| 1 | 插件配置 `config.sag2Home`（**填了只认它**） |
| 2 | 环境变量 `SAG2_HOME` |
| 3 | bootstrap 的默认目录（见上） |
| 4 | 插件包内的 `runtime/` |
| 5 | 插件包往上两级的 `sag2/`（如 `…/spaces/plugins/dsh-sag2-manager` → `…/spaces/sag2`） |
| 6 | 插件包往上两级的 `Harness-spaces/sag2/` |
| 7 | `~/Harness-spaces/sag2` |

固定路径：在 profile 的 `cordis.patch.yml` 里给插件行加配置：

```yaml
- id: sag2-manager
  name: dsh-sag2-manager
  config:
    sag2Home: 'C:\sag2'
```

Windows 下路径斜杠两种都行（`C:/sag2`）。

## 怎么用

### 设置页 — SAG2 知识库

1. 顶部三格：分区数 / 文档数 / 分块数；右上角 **刷新** 重新读取索引。
2. **分区**：点胶囊切换（「全部」= 不过滤）；选中的分区也是**导入目标**（没选时是 `default`）。
3. **新建分区**：输入名字回车或点「新建分区」；名字保存到 `data/libraries.json`，即使 0 篇文档也会保留。
4. **拖拽导入**：把文件拖进虚线框松手，或点框选文件（可多选，逐个上传）。
   每行显示进度与结果；同一分区同名文件会替换旧文档，结果会注明「已替换同名旧文档」。
5. 删除文档：文档行右侧垃圾桶 → 行内确认。删除分区：选中分区后点「删除分区「X」」→ 确认。
6. 底部显示当前 `sag.db` 路径。

支持 `.md .markdown .txt .rst`（直接读）和 `.pdf .docx .xlsx .xls .pptx .csv`（经 markitdown 转成文本）。
单文件上限 **200 MB**；扫描版 PDF（无文字层）不能识别，不会自动 OCR。

### 会话级检索范围

输入框左侧的「知识库」按钮（带一个数字徽标）打开面板：勾选本会话要检索的分区，**改动立即保存、立即生效**。
没有设置过的会话默认继承「全部分区」；全不勾选表示本会话不检索任何分区。

### 对话里的六个工具

在对话中直接说「用 SAG2 找一下……」「把这个文件加进知识库」即可，模型会调用下面的工具：

| 工具 | 作用 |
| --- | --- |
| `sag2_search` | 检索，返回原文分块、来源文档、分区、标题、分数。不传 `library` 时用本会话选择的范围，结果带 `libraries_used` 和 `scope_source`（`session` / `all` / `argument`） |
| `sag2_ingest` | 写入一段文本（`text`、`title`、`library`） |
| `sag2_ingest_file` | 导入一个本地文件（`path`、可选 `library` / `title`；不传 library 用父文件夹名） |
| `sag2_import_dir` | 递归导入一个目录；传了 `library` 全部归它，否则用顶层子文件夹名 |
| `sag2_libraries` | 列分区及文档数 |
| `sag2_stats` | 索引路径、健康状态、模型是否已加载、分区计数 |

`sag2_search` 的参数：`query`（必填）、`library`（覆盖本会话选择）、`top_k`（默认 8，最大 50）、
`max_hops`（默认 2，最大 2）、`candidate_k`（默认 30，最大 200）。

## 结构

| 路径 | 说明 |
| --- | --- |
| `lib/index.js` | Host 半边：7 条路由、6 个 Host 工具、SAG2 运行环境探测、worker 客户端、`data/libraries.json` 与 `data/sessions.json` 的读写 |
| `lib/client.js` | 浏览器半边：`settings.section`（设置页）和 `conversation.input.left`（会话选择按钮） |
| `backend/bridge.py` | 引擎操作：search / ingest / ingest_file / import_dir / delete / state / libraries / stats |
| `backend/store.py` | 纯 stdlib 只读数据层（SQLite + 登记表） |
| `backend/worker.py` | 常驻 JSON-lines worker：并发处理，变更类操作串行 |
| `backend/snapshot.py` | worker 起不来时的只读快照回退 |
| `backend/bootstrap.py` | 一键搭建运行时（venv、依赖、模型、自检） |
| `backend/requirements.txt` | Python 依赖清单 |
| `backend/vendor/sag2/` | 第三方 SAG-Benchmark 脚本（Zleap Team，MIT，保留上游 LICENSE） |
| `docs/SETUP.md` | 更详细的配置、数据格式与排障 |
| `THIRD_PARTY_NOTICES.md` | 第三方许可与出处 |

## 接口与数据

- 所有路由在 DSH 的 `webServer` 上注册，走 DSH 默认登录态，不做匿名放行。
- 数据格式是纯 JSON + SQLite 文件，可直接备份 `data/` 目录；软删除的文档行仍留在库里，`sag.db` 不会自动缩小。
- worker 协议：stdin/stdout 每行一个 JSON（`{"id": n, "op": "...", "args": {...}}` → `{"id": n, "ok": true, "result": ...}`）。
  不传 `SAG2_HOME` 时默认使用本包目录；环境变量 `SAG2_DB` / `SAG2_MODEL_DIR` / `SAG2_CACHE_DIR` / `SAG2_DEVICE` / `SAG2_BATCH_SIZE` 可覆盖对应路径与设备。
- 设置页路由：`GET /sag2-manager/state`、`POST /sag2-manager/import?library=&name=`、`POST /sag2-manager/libraries`、
  `POST /sag2-manager/libraries/delete`、`POST /sag2-manager/documents/delete`、`GET|POST /sag2-manager/session`。

## 已知限制

- 不能重命名或移动文档；删除是软删除（清空 `active_version`），分块行仍占库，数据库不会缩小。
- 删除只在设置页提供，不暴露给模型；`sag2_search` 的显式 `library` 只影响那一次调用。
- 页面不做搜索框：检索走对话里的 `sag2_search`。
- worker 起不来时（Python 损坏、正在重启），列表读取会回退为新起一次 `backend/snapshot.py`，结果相同但慢一点。
- 上传逐个进行，不并发；不支持扫描版 PDF 的 OCR。
- 需要本地 Python 3.11+ 和约 1.1 GB 的 Qwen3-Reranker-0.6B 模型；纯 CPU 首次检索会慢（加载模型）。

## 开发

```bash
npm test        # node --test：Host 路由 + 客户端冒烟 + 包元数据（不需要装依赖）
npm run check   # 语法检查
python backend/bootstrap.py --check   # 运行时体检
```

浏览器半边只使用 DSH 提供的 React（`require('react')`），不打包、不构建。

## 许可

[MIT](./LICENSE) © 2026 liuwei1019。

`backend/vendor/sag2/` 是第三方 SAG-Benchmark 脚本（MIT，Copyright (c) 2026 Zleap Team，
上游 `Zleap-AI/SAG-Benchmark`，LICENSE 随附）；其余依赖与模型的许可见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
