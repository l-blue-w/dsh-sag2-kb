/**
 * dsh-sag2-manager — Host half.
 *
 * The plugin pairs a local SAG2 indexing engine with a settings page and a
 * per-conversation knowledge scope picker. This file serves those browser
 * callers (HTTP routes under /sag2-manager) and registers six model-facing
 * Host tools. The Python engine runs in one long-lived worker process; the
 * workers are keyed by runtime home directory.
 *
 * Routes (DSH's normal web authentication applies):
 *   GET  /sag2-manager/state
 *   POST /sag2-manager/import?library=&name=
 *   POST /sag2-manager/libraries
 *   POST /sag2-manager/libraries/delete
 *   POST /sag2-manager/documents/delete
 *   GET|POST /sag2-manager/session
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-sag2-manager'
export const inject = ['webServer', 'tools']

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const BACKEND_DIR = path.join(ROOT, 'backend')
const WORKER_FILE = path.join(BACKEND_DIR, 'worker.py')
const SNAPSHOT_FILE = path.join(BACKEND_DIR, 'snapshot.py')
const PREFIX = '/sag2-manager'

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024
const SUFFIXES = new Set(['.md', '.markdown', '.txt', '.rst', '.pdf', '.docx', '.xlsx', '.xls', '.pptx', '.csv'])
const SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/
const SESSION_LIMIT = 500
const STATE_CALL_TIMEOUT = 60000
const DEFAULT_CALL_TIMEOUT = 300000

/** Error whose message is safe to show to the person using the page. */
export class UserError extends Error {}

const describe = (error) => (error instanceof Error ? error.message : String(error))

function pythonFor(home) {
  return process.platform === 'win32'
    ? path.join(home, '.venv', 'Scripts', 'python.exe')
    : path.join(home, '.venv', 'bin', 'python')
}

function pythonExists(home) {
  try {
    return existsSync(pythonFor(home))
  } catch {
    return false
  }
}

function bootstrapDefaultHome() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'dsh-sag2-manager')
  }
  return path.join(homedir(), '.local', 'share', 'dsh-sag2-manager')
}

/**
 * Find the SAG2 runtime directory. An explicit `config.sag2Home` is authoritative;
 * otherwise SAG2_HOME, the bootstrap default directory and a few conventional
 * locations are probed, and the first one with a virtualenv Python wins.
 * @param {any} config @param {string[]} [extra] @returns {{ home: string, tried: string[] }}
 */
export function resolveSag2Home(config, extra = []) {
  if (config && typeof config === 'object' && typeof config.sag2Home === 'string' && config.sag2Home.trim() !== '') {
    const pinned = path.resolve(config.sag2Home.trim())
    return { home: pinned, tried: [pinned] }
  }
  const candidates = []
  const add = (value) => {
    if (typeof value === 'string' && value.trim() !== '') {
      const absolute = path.resolve(value.trim())
      if (!candidates.includes(absolute)) candidates.push(absolute)
    }
  }
  add(process.env.SAG2_HOME)
  add(bootstrapDefaultHome())
  add(path.join(ROOT, 'runtime'))
  add(path.resolve(ROOT, '..', '..', 'sag2'))
  add(path.resolve(ROOT, '..', '..', 'Harness-spaces', 'sag2'))
  add(path.join(homedir(), 'Harness-spaces', 'sag2'))
  for (const item of extra) add(item)
  const hit = candidates.find(pythonExists)
  return { home: hit === undefined ? (candidates[0] || path.join(ROOT, 'runtime')) : hit, tried: candidates }
}

/**
 * Add registered-but-empty library names (documents: 0, chunks: 0) to the rows
 * read from the index, and sort the union case-insensitively.
 * @param {{ name?: unknown, documents?: unknown, chunks?: unknown }[]} rows
 * @param {string[]} names
 */
export function mergeLibraries(rows, names) {
  const merged = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = String(row && row.name !== undefined ? row.name : '').trim()
    if (key === '') continue
    merged.set(key, { name: key, documents: Number(row.documents) || 0, chunks: Number(row.chunks) || 0 })
  }
  for (const value of Array.isArray(names) ? names : []) {
    const key = String(value).trim()
    if (key !== '' && !merged.has(key)) merged.set(key, { name: key, documents: 0, chunks: 0 })
  }
  return [...merged.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
}

// ---------------------------------------------------------------------------
// Worker process pool
// ---------------------------------------------------------------------------

class WorkerBridge {
  constructor(home) {
    this.home = home
    this.child = null
    this.sequence = 0
    this.waiting = new Map()
    this.stdoutBuffer = ''
    this.stderrTail = ''
    this.closed = false
  }

  ensure() {
    if (this.closed) return null
    if (this.child !== null) return this.child
    let child
    try {
      child = spawn(pythonFor(this.home), ['-X', 'utf8', WORKER_FILE], {
        cwd: this.home,
        env: {
          ...process.env,
          SAG2_HOME: this.home,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          HF_HUB_OFFLINE: '1',
          HF_HUB_DISABLE_TELEMETRY: '1',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch {
      return null
    }
    this.child = child
    this.stdoutBuffer = ''
    this.stderrTail = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => this.consume(child, chunk))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000)
    })
    child.on('error', (error) => this.retire(child, 'SAG2 后端启动失败：' + describe(error)))
    child.on('exit', (code, signal) => {
      const reason = code === null ? String(signal || 'signal') : '退出码 ' + code
      const tail = this.stderrTail.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop()
      this.retire(child, 'SAG2 后端已退出（' + reason + '）' + (tail ? '：' + tail : ''))
    })
    return child
  }

  consume(child, chunk) {
    if (this.child !== child) return
    this.stdoutBuffer += chunk
    let cut = this.stdoutBuffer.indexOf('\n')
    while (cut >= 0) {
      const line = this.stdoutBuffer.slice(0, cut).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(cut + 1)
      cut = this.stdoutBuffer.indexOf('\n')
      if (line === '') continue
      let frame
      try {
        frame = JSON.parse(line)
      } catch {
        continue
      }
      const waiter = this.waiting.get(frame.id)
      if (waiter === undefined) continue
      this.waiting.delete(frame.id)
      clearTimeout(waiter.timer)
      if (frame.ok === true) waiter.resolve(frame.result)
      else waiter.reject(new UserError(typeof frame.error === 'string' && frame.error !== '' ? frame.error : 'SAG2 处理失败'))
    }
  }

  retire(child, reason) {
    if (this.child !== child) return
    this.child = null
    try {
      child.stdin.destroy()
      child.stdout.destroy()
      child.stderr.destroy()
    } catch { /* already closed */ }
    const failure = new UserError(reason)
    for (const waiter of this.waiting.values()) {
      clearTimeout(waiter.timer)
      waiter.reject(failure)
    }
    this.waiting.clear()
  }

  request(op, args, timeoutMs = DEFAULT_CALL_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const child = this.ensure()
      if (child === null) {
        reject(new UserError('无法启动 SAG2 后端（' + pythonFor(this.home) + '）'))
        return
      }
      const id = ++this.sequence
      const timer = setTimeout(() => {
        if (!this.waiting.has(id)) return
        this.waiting.delete(id)
        reject(new UserError('SAG2 处理超时（' + Math.round(timeoutMs / 1000) + ' 秒）'))
      }, timeoutMs)
      this.waiting.set(id, { resolve, reject, timer })
      try {
        child.stdin.write(JSON.stringify({ id, op, args: args || {} }) + '\n')
      } catch (error) {
        clearTimeout(timer)
        this.waiting.delete(id)
        reject(new UserError('写入 SAG2 后端失败：' + describe(error)))
      }
    })
  }

  close() {
    this.closed = true
    const child = this.child
    if (child !== null) {
      this.retire(child, 'SAG2 后端已关闭')
      try {
        child.stdin.end()
        child.kill()
      } catch { /* already gone */ }
    }
  }
}

const bridgePool = new Map()

function bridgeFor(home) {
  let bridge = bridgePool.get(home)
  if (bridge === undefined) {
    bridge = new WorkerBridge(home)
    bridgePool.set(home, bridge)
  }
  return bridge
}

function closeAllBridges() {
  for (const bridge of bridgePool.values()) bridge.close()
  bridgePool.clear()
}

// ---------------------------------------------------------------------------
// One-shot snapshot fallback
// ---------------------------------------------------------------------------

function lastJsonObject(text) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(lines[index])
      if (value !== null && typeof value === 'object') return value
    } catch { /* not the payload line */ }
  }
  throw new UserError('SAG2 返回了无法解析的结果')
}

function runSnapshot(home) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(pythonFor(home), ['-X', 'utf8', SNAPSHOT_FILE], {
        cwd: home,
        env: {
          ...process.env,
          SAG2_HOME: home,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      reject(new UserError('无法启动 SAG2 的 Python：' + describe(error)))
      return
    }
    let out = ''
    let err = ''
    let settled = false
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* gone */ }
      finish(new UserError('读取 SAG2 索引超时'))
    }, 30000)
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value)
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { err = (err + chunk).slice(-4000) })
    child.on('error', (error) => finish(new UserError('无法启动 SAG2 的 Python：' + describe(error))))
    child.on('close', (code) => {
      if (code !== 0) {
        const tail = err.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop()
        finish(new UserError(tail || ('读取 SAG2 索引失败（退出码 ' + code + '）')))
        return
      }
      finish(null, out)
    })
  })
}

/** Rows for the page: index rows merged with registered empty-library names. */
async function readState(home) {
  let value
  try {
    value = await bridgeFor(home).request('state', {}, STATE_CALL_TIMEOUT)
  } catch {
    value = lastJsonObject(await runSnapshot(home))
  }
  if (!value || value.ok !== true) {
    throw new UserError(value && typeof value.error === 'string' ? value.error : '读取 SAG2 索引失败')
  }
  const registered = await readLibraryRegistry(home)
  return {
    ok: true,
    dbPath: typeof value.dbPath === 'string' ? value.dbPath : '',
    libraries: mergeLibraries(Array.isArray(value.libraries) ? value.libraries : [], registered),
    documents: Array.isArray(value.documents) ? value.documents : [],
  }
}

// ---------------------------------------------------------------------------
// Library name registry  (<home>/data/libraries.json)
// ---------------------------------------------------------------------------

function registryFile(home) {
  return path.join(home, 'data', 'libraries.json')
}

function validateLibraryName(name) {
  if (/[\\/\0]/.test(name)) throw new UserError('分区名不能包含 / 或 \\')
  if (name.length > 80) throw new UserError('分区名不能超过 80 个字符')
  if (name === '.' || name === '..') throw new UserError('分区名不能是 . 或 ..')
  return name
}

function acceptLibraryName(raw) {
  if (raw === undefined || raw === null) return 'default'
  if (typeof raw !== 'string') throw new UserError('分区名必须是文本')
  const trimmed = raw.trim()
  if (trimmed === '') return 'default'
  return validateLibraryName(trimmed)
}

async function readLibraryRegistry(home) {
  let text
  try {
    text = await readFile(registryFile(home), 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw new UserError('读取分区登记失败：' + describe(error))
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  const list = parsed && Array.isArray(parsed.libraries) ? parsed.libraries : []
  const names = []
  for (const item of list) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed !== '' && !names.includes(trimmed)) names.push(trimmed)
  }
  return names
}

async function writeLibraryRegistry(home, names) {
  const target = registryFile(home)
  await mkdir(path.dirname(target), { recursive: true })
  const temp = target + '.' + process.pid + '.' + Date.now() + '.tmp'
  await writeFile(temp, JSON.stringify({ version: 1, libraries: names }, null, 2) + '\n', 'utf8')
  await rename(temp, target)
}

/** Serialises tasks that read-modify-write one small JSON file. */
const fileQueues = new Map()
function enqueue(key, task) {
  const previous = fileQueues.get(key) || Promise.resolve()
  const run = previous.then(task, task)
  const settled = run.then(() => {}, () => {})
  fileQueues.set(key, settled)
  settled.then(() => {
    if (fileQueues.get(key) === settled) fileQueues.delete(key)
  })
  return run
}

async function registerLibrary(home, rawName) {
  if (typeof rawName !== 'string') throw new UserError('缺少分区名')
  const name = rawName.trim()
  if (name === '') throw new UserError('分区名不能为空')
  validateLibraryName(name)
  return enqueue('lib:' + home, async () => {
    const names = await readLibraryRegistry(home)
    if (names.includes(name)) return { ok: true, name, created: false }
    names.push(name)
    await writeLibraryRegistry(home, names)
    return { ok: true, name, created: true }
  })
}

// ---------------------------------------------------------------------------
// Per-conversation selection  (<home>/data/sessions.json)
// ---------------------------------------------------------------------------

function sessionFile(home) {
  return path.join(home, 'data', 'sessions.json')
}

function validSessionId(value) {
  return typeof value === 'string' && SESSION_ID_RE.test(value)
}

async function readSessionMap(home) {
  let parsed
  try {
    parsed = JSON.parse(await readFile(sessionFile(home), 'utf8'))
  } catch {
    return {}
  }
  const sessions = parsed && parsed.sessions
  if (sessions === null || typeof sessions !== 'object' || Array.isArray(sessions)) return {}
  const clean = {}
  for (const [id, chosen] of Object.entries(sessions)) {
    if (!validSessionId(id) || !Array.isArray(chosen)) continue
    clean[id] = [...new Set(chosen.filter((item) => typeof item === 'string' && item !== ''))]
  }
  return clean
}

async function writeSessionMap(home, sessions) {
  const target = sessionFile(home)
  await mkdir(path.dirname(target), { recursive: true })
  const temp = target + '.' + process.pid + '.' + Date.now() + '.tmp'
  await writeFile(temp, JSON.stringify({ version: 1, sessions }, null, 2) + '\n', 'utf8')
  await rename(temp, target)
}

/** @returns {Promise<string[]|undefined>} undefined means "no record, inherit everything". */
export async function readSessionSelection(home, sessionId) {
  const sessions = await readSessionMap(home)
  return Object.hasOwn(sessions, sessionId) ? sessions[sessionId] : undefined
}

export async function writeSessionSelection(home, sessionId, names) {
  return enqueue('sess:' + home, async () => {
    const sessions = await readSessionMap(home)
    delete sessions[sessionId]
    sessions[sessionId] = names
    const ids = Object.keys(sessions)
    while (ids.length > SESSION_LIMIT) {
      const oldest = ids.shift()
      delete sessions[oldest]
    }
    await writeSessionMap(home, sessions)
    return names
  })
}

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

function readJsonBody(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > maxBytes) {
        fail(new UserError('请求体过大'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      if (size === 0) {
        resolve(null)
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new UserError('请求体不是合法 JSON'))
      }
    })
    req.on('error', (error) => fail(new UserError('读取请求体失败：' + describe(error))))
  })
}

function writeUpload(req, destination) {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(destination)
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      req.removeListener('data', onData)
      out.destroy()
      reject(error)
    }
    const onData = (chunk) => {
      size += chunk.length
      if (size > MAX_UPLOAD_BYTES) {
        fail(new UserError('文件超过 ' + Math.floor(MAX_UPLOAD_BYTES / 1048576) + ' MB 上限'))
        return
      }
      if (!out.write(chunk)) {
        req.pause()
        out.once('drain', () => req.resume())
      }
    }
    req.on('data', onData)
    req.on('end', () => {
      if (settled) return
      out.end(() => {
        if (settled) return
        settled = true
        resolve(size)
      })
    })
    req.on('error', (error) => fail(new UserError('上传中断：' + describe(error))))
    out.on('error', (error) => fail(new UserError('写入临时文件失败：' + describe(error))))
  })
}

function cleanFileName(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') throw new UserError('缺少文件名')
  const base = path.basename(raw.trim())
  if (base === '' || base === '.' || base === '..') throw new UserError('缺少文件名')
  if (base.includes('\0')) throw new UserError('文件名包含非法字符')
  if (!SUFFIXES.has(path.extname(base).toLowerCase())) {
    throw new UserError('不支持的文件类型：' + (path.extname(base) || '（无扩展名）'))
  }
  return base
}

async function receiveUpload(requireHome, rawLibrary, rawName, req) {
  const library = acceptLibraryName(rawLibrary)
  const fileName = cleanFileName(rawName)
  const title = path.basename(fileName, path.extname(fileName))
  const workdir = await mkdtemp(path.join(tmpdir(), 'sag2-upload-'))
  try {
    const bytes = await writeUpload(req, path.join(workdir, fileName))
    if (bytes === 0) throw new UserError('文件是空的')
    const home = requireHome()
    const result = await bridgeFor(home).request(
      'ingest_file',
      { path: path.join(workdir, fileName), library, title },
      300000,
    )
    if (result && typeof result.error === 'string') throw new UserError(result.error)
    return {
      ok: true,
      library: typeof result.library === 'string' ? result.library : library,
      title: typeof result.title === 'string' ? result.title : title,
      chunks: Number(result.chunks) || 0,
      converter: typeof result.converter === 'string' ? result.converter : '',
      sourceId: typeof result.source_id === 'string' ? result.source_id : '',
      replaced: result.replaced === true,
    }
  } finally {
    await rm(workdir, { recursive: true, force: true })
  }
}

async function removeOneDocument(home, rawLibrary, rawSourceId) {
  const library = typeof rawLibrary === 'string' ? rawLibrary.trim() : ''
  if (library === '') throw new UserError('缺少分区名')
  validateLibraryName(library)
  const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : ''
  if (sourceId === '') throw new UserError('缺少 sourceId')
  return bridgeFor(home).request('delete_document', { library, sourceId })
}

async function removeLibrary(home, rawName) {
  if (typeof rawName !== 'string') throw new UserError('缺少分区名')
  const name = rawName.trim()
  if (name === '') throw new UserError('分区名不能为空')
  validateLibraryName(name)
  const result = await bridgeFor(home).request('delete_library', { library: name })
  if (result && result.error) throw new UserError(String(result.error))

  await enqueue('lib:' + home, async () => {
    const names = await readLibraryRegistry(home)
    if (names.includes(name)) await writeLibraryRegistry(home, names.filter((item) => item !== name))
  })
  await enqueue('sess:' + home, async () => {
    const sessions = await readSessionMap(home)
    let changed = false
    for (const [id, chosen] of Object.entries(sessions)) {
      if (!chosen.includes(name)) continue
      sessions[id] = chosen.filter((item) => item !== name)
      changed = true
    }
    if (changed) await writeSessionMap(home, sessions)
  })
  return { ok: true, library: name, deleted: Number(result && result.deleted) || 0 }
}

// ---------------------------------------------------------------------------
// Host tools
// ---------------------------------------------------------------------------

function registerTools(ctx, requireHome) {
  const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
  const output = { schema: { type: 'object' }, render }

  ctx.tools.register({
    name: 'sag2_search',
    description:
      'Search the local SAG2 knowledge base and return matching passages with their source document, library, '
      + 'heading and score. By default the search uses the libraries ticked for the current conversation; '
      + 'pass library to search one library instead. The result includes libraries_used and scope_source.',
    parameters: {
      query: { type: 'string', required: true, description: 'Question or keywords to search for.' },
      library: { type: 'string', description: 'Search only this library; overrides the conversation selection.' },
      top_k: { type: 'integer', description: 'Number of hits to return (default 8, max 50).' },
      max_hops: { type: 'integer', description: 'Query expansion rounds (default 2, max 2).' },
      candidate_k: { type: 'integer', description: 'How many BM25 candidates the reranker scores (default 30, max 200).' },
    },
    output,
    timeoutMs: 300000,
    async execute(args, exec) {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      if (query === '') throw new Error('query is required')
      const home = requireHome()
      const explicit = typeof args.library === 'string' ? args.library.trim() : ''
      let libraries = null
      let source = 'all'
      if (explicit !== '') {
        libraries = [explicit]
        source = 'argument'
      } else {
        const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
        if (validSessionId(sessionId)) {
          const stored = await readSessionSelection(home, sessionId)
          if (stored !== undefined) {
            libraries = stored
            source = 'session'
          }
        }
      }
      const result = await bridgeFor(home).request('search', {
        query,
        libraries,
        top_k: typeof args.top_k === 'number' ? args.top_k : 8,
        max_hops: typeof args.max_hops === 'number' ? args.max_hops : 2,
        candidate_k: typeof args.candidate_k === 'number' ? args.candidate_k : 30,
      }, 300000)
      return {
        ...result,
        libraries_used: libraries === null ? 'all' : libraries,
        scope_source: source,
      }
    },
  })

  ctx.tools.register({
    name: 'sag2_ingest',
    description: 'Add a text document to the local SAG2 knowledge base. The same title in the same library is replaced.',
    parameters: {
      text: { type: 'string', required: true, description: 'Document text (UTF-8).' },
      title: { type: 'string', required: true, description: 'Document title.' },
      library: { type: 'string', description: 'Target library; defaults to default.' },
    },
    output,
    timeoutMs: 180000,
    async execute(args) {
      const home = requireHome()
      return bridgeFor(home).request('ingest', {
        text: args.text,
        title: args.title,
        library: String(args.library || ''),
      }, 180000)
    },
  })

  ctx.tools.register({
    name: 'sag2_ingest_file',
    description:
      'Add one local file to the SAG2 knowledge base (.md/.markdown/.txt/.rst, or .pdf/.docx/.xlsx/.xls/.pptx/.csv '
      + 'converted with markitdown). Without library it is filed under the file\'s parent folder name.',
    parameters: {
      path: { type: 'string', required: true, description: 'Absolute path of the file to add.' },
      library: { type: 'string', description: 'Target library; defaults to the parent folder name.' },
      title: { type: 'string', description: 'Document title; defaults to the file name without extension.' },
    },
    output,
    timeoutMs: 300000,
    async execute(args) {
      const home = requireHome()
      return bridgeFor(home).request('ingest_file', {
        path: String(args.path || ''),
        library: String(args.library || ''),
        title: String(args.title || ''),
      }, 300000)
    },
  })

  ctx.tools.register({
    name: 'sag2_import_dir',
    description:
      'Recursively add every supported file under a folder (text and markitdown formats). '
      + 'When library is given every file goes there; otherwise a top-level subfolder names the library.',
    parameters: {
      directory: { type: 'string', required: true, description: 'Folder to scan recursively.' },
      library: { type: 'string', description: 'Optional fixed target library.' },
    },
    output,
    timeoutMs: 600000,
    async execute(args) {
      const home = requireHome()
      return bridgeFor(home).request('import_dir', {
        directory: String(args.directory || ''),
        library: String(args.library || ''),
      }, 600000)
    },
  })

  ctx.tools.register({
    name: 'sag2_libraries',
    description: 'List the local SAG2 libraries with their document counts.',
    parameters: {},
    output,
    timeoutMs: 30000,
    async execute() {
      const home = requireHome()
      return bridgeFor(home).request('libraries', {}, 30000)
    },
  })

  ctx.tools.register({
    name: 'sag2_stats',
    description: 'Show SAG2 index status: database path, chunk counts, engine health and whether the reranker is loaded.',
    parameters: {},
    output,
    timeoutMs: 30000,
    async execute() {
      const home = requireHome()
      return bridgeFor(home).request('stats', {}, 30000)
    },
  })
}

// ---------------------------------------------------------------------------
// Plugin entry
// ---------------------------------------------------------------------------

/** @param {any} ctx @param {{ sag2Home?: string }} [config] */
export function apply(ctx, config) {
  const requireHome = () => {
    const resolved = resolveSag2Home(config)
    if (!pythonExists(resolved.home)) {
      throw new UserError(
        '找不到本地 SAG2 的 Python：' + pythonFor(resolved.home)
        + '（已尝试：' + resolved.tried.join('、') + '）。'
        + '请运行 backend/bootstrap.py 安装运行时，或在插件配置里设置 sag2Home。',
      )
    }
    return resolved.home
  }

  const wrap = (handler) => (req, res) => {
    Promise.resolve()
      .then(() => handler(req, res))
      .catch((error) => {
        try { req.resume() } catch { /* nothing left to drain */ }
        if (res.headersSent) {
          try { res.end() } catch { /* closed */ }
          return
        }
        sendJson(res, error instanceof UserError ? 400 : 500, { ok: false, error: describe(error) })
      })
  }

  const mount = (suffix, handler) => ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: PREFIX + suffix, handler: wrap(handler) }),
    'sag2-manager route ' + suffix,
  )

  mount('/state', async (req, res) => {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: '只支持 GET 请求' })
      return
    }
    sendJson(res, 200, await readState(requireHome()))
  })

  mount('/import', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
      return
    }
    const url = new URL(req.url || '/', 'http://dsh.local')
    const result = await receiveUpload(requireHome, url.searchParams.get('library'), url.searchParams.get('name'), req)
    sendJson(res, 200, result)
  })

  mount('/libraries', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
      return
    }
    const body = await readJsonBody(req)
    if (body === null || typeof body !== 'object') throw new UserError('缺少请求体：{ "name": "分区名" }')
    sendJson(res, 200, await registerLibrary(requireHome(), body.name))
  })

  mount('/libraries/delete', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
      return
    }
    const body = await readJsonBody(req)
    if (body === null || typeof body !== 'object') throw new UserError('缺少请求体：{ "name": "分区名" }')
    sendJson(res, 200, await removeLibrary(requireHome(), body.name))
  })

  mount('/documents/delete', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: '只支持 POST 请求' })
      return
    }
    const body = await readJsonBody(req)
    if (body === null || typeof body !== 'object') throw new UserError('缺少请求体：{ "library": "分区名", "sourceId": "…" }')
    const result = await removeOneDocument(requireHome(), body.library, body.sourceId)
    sendJson(res, 200, { ok: true, ...result })
  })

  mount('/session', async (req, res) => {
    const url = new URL(req.url || '/', 'http://dsh.local')
    if (req.method === 'GET') {
      const sessionId = url.searchParams.get('sessionId')
      if (!validSessionId(sessionId)) {
        sendJson(res, 400, { ok: false, error: 'sessionId 缺失或格式不合法' })
        return
      }
      const home = requireHome()
      const libraries = (await readState(home)).libraries
      const stored = await readSessionSelection(home, sessionId)
      const known = new Set(libraries.map((row) => String(row.name)))
      const effective = stored === undefined ? [...known] : stored
      sendJson(res, 200, {
        ok: true,
        libraries,
        selected: effective.filter((item) => known.has(item)),
        inherited: stored === undefined,
      })
      return
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: '只支持 GET / POST 请求' })
      return
    }
    const body = await readJsonBody(req)
    if (body === null || typeof body !== 'object') {
      throw new UserError('缺少请求体：{ "sessionId": "session-…", "libraries": ["…"] }')
    }
    if (!validSessionId(body.sessionId)) throw new UserError('sessionId 缺失或格式不合法')
    if (!Array.isArray(body.libraries)) throw new UserError('libraries 必须是数组')
    const home = requireHome()
    const known = new Set((await readState(home)).libraries.map((row) => String(row.name)))
    const wanted = [...new Set(body.libraries.filter((item) => typeof item === 'string' && known.has(item)))]
    const selected = await writeSessionSelection(home, body.sessionId, wanted)
    sendJson(res, 200, { ok: true, selected, inherited: false })
  })

  registerTools(ctx, requireHome)

  // Start the worker as soon as the plugin is applied so the first search does not
  // also pay for the Python imports.
  ctx.effect(() => {
    try {
      const resolved = resolveSag2Home(config)
      if (pythonExists(resolved.home)) bridgeFor(resolved.home).ensure()
    } catch { /* no runtime yet: the routes and tools explain that when called */ }
    return () => { closeAllBridges() }
  }, 'sag2-manager worker pool')
}
