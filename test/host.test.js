import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  apply,
  mergeLibraries,
  readSessionSelection,
  resolveSag2Home,
  writeSessionSelection,
} from '../lib/index.js'

const ROUTES = [
  '/sag2-manager/documents/delete',
  '/sag2-manager/import',
  '/sag2-manager/libraries',
  '/sag2-manager/libraries/delete',
  '/sag2-manager/session',
  '/sag2-manager/state',
].sort()

async function makeServer(config) {
  const routes = new Map()
  const tools = new Map()
  const cleanups = []
  const ctx = {
    effect(fn) {
      const off = fn()
      if (typeof off === 'function') cleanups.push(off)
    },
    webServer: {
      register(spec) {
        routes.set(spec.path, spec.handler)
        return () => { routes.delete(spec.path) }
      },
    },
    tools: {
      register(spec) {
        tools.set(spec.name, spec)
        return () => { tools.delete(spec.name) }
      },
    },
  }
  apply(ctx, config)
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    const handler = routes.get(pathname)
    if (!handler) {
      res.writeHead(404)
      res.end('no route')
      return
    }
    handler(req, res)
  })
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
  return { server, routes, tools, cleanups, port }
}

async function stop(s) {
  for (const off of s.cleanups.slice().reverse()) {
    try { off() } catch { /* already stopped */ }
  }
  await new Promise((resolve) => s.server.close(() => resolve()))
}

async function tempDir(tag) {
  return mkdtemp(path.join(tmpdir(), tag))
}

/** A runtime directory whose .venv Python exists but is not executable code. */
async function homeWithFakeVenv() {
  const dir = await tempDir('sag2-home-')
  const bin = path.join(dir, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin')
  await mkdir(bin, { recursive: true })
  const exe = path.join(bin, process.platform === 'win32' ? 'python.exe' : 'python')
  await writeFile(exe, '')
  if (process.platform !== 'win32') await chmod(exe, 0o644)
  return dir
}

test('registers the six routes and the six Host tools', async () => {
  const dir = await tempDir('sag2-routes-')
  const s = await makeServer({ sag2Home: dir })
  try {
    assert.deepEqual([...s.routes.keys()].sort(), ROUTES)
    assert.deepEqual([...s.tools.keys()].sort(), [
      'sag2_import_dir', 'sag2_ingest', 'sag2_ingest_file', 'sag2_libraries', 'sag2_search', 'sag2_stats',
    ])
    for (const name of s.tools.keys()) {
      const tool = s.tools.get(name)
      assert.equal(typeof tool.execute, 'function', name)
      assert.equal(typeof tool.parameters, 'object', name)
      assert.equal(tool.output.schema.type, 'object')
      assert.equal(typeof tool.output.render, 'function')
    }
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})

test('state route explains a missing runtime and rejects non-GET', async () => {
  const dir = await tempDir('sag2-no-venv-')
  const s = await makeServer({ sag2Home: dir })
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/state`)
    const data = await res.json()
    assert.equal(res.status, 400)
    assert.equal(data.ok, false)
    assert.match(data.error, /找不到本地 SAG2 的 Python/)
    const post = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/state`, { method: 'POST' })
    assert.equal(post.status, 405)
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})

test('import rejects unsupported extensions, empty bodies and bad library names', async () => {
  const dir = await tempDir('sag2-upload-')
  const s = await makeServer({ sag2Home: dir })
  try {
    const base = `http://127.0.0.1:${s.port}/sag2-manager/import`
    const bad = await fetch(`${base}?library=lib&name=a.exe`, { method: 'POST', body: 'x' })
    assert.equal(bad.status, 400)
    assert.match((await bad.json()).error, /不支持的文件类型/)
    const empty = await fetch(`${base}?library=lib&name=a.md`, { method: 'POST', body: '' })
    assert.equal(empty.status, 400)
    assert.match((await empty.json()).error, /空/)
    const slash = await fetch(`${base}?library=${encodeURIComponent('a/b')}&name=x.md`, { method: 'POST', body: 'hi' })
    assert.equal(slash.status, 400)
    const get = await fetch(`${base}?library=lib&name=x.md`)
    assert.equal(get.status, 405)
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})

test('POST /libraries registers a name once and state reads it back from the registry', async () => {
  const dir = await homeWithFakeVenv()
  const s = await makeServer({ sag2Home: dir })
  try {
    const post = (name) => fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    const first = await post(' 合同 ')
    assert.equal(first.status, 200)
    assert.deepEqual(await first.json(), { ok: true, name: '合同', created: true })
    const again = await post('合同')
    assert.deepEqual(await again.json(), { ok: true, name: '合同', created: false })
    const saved = JSON.parse(await readFile(path.join(dir, 'data', 'libraries.json'), 'utf8'))
    assert.deepEqual(saved.libraries, ['合同'])
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})

test('libraries route rejects invalid names, bodies and other methods', async () => {
  const dir = await homeWithFakeVenv()
  const s = await makeServer({ sag2Home: dir })
  try {
    const url = `http://127.0.0.1:${s.port}/sag2-manager/libraries`
    const post = (body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    assert.equal((await post(JSON.stringify({ name: 'a/b' }))).status, 400)
    assert.equal((await post(JSON.stringify({ name: '' }))).status, 400)
    assert.equal((await post('not json')).status, 400)
    assert.equal((await post('{}')).status, 400)
    assert.equal((await fetch(url)).status, 405)
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})

test('session route validates ids and bodies; selection helpers persist the empty choice', async () => {
  const dir = await homeWithFakeVenv()
  const s = await makeServer({ sag2Home: dir })
  const sessionId = 'session-11111111-2222-3333-4444-555555555555'
  try {
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/session?sessionId=bad id`)).status, 400)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/session`, { method: 'PUT' })).status, 405)
    const bad = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, libraries: '合同' }),
    })
    assert.equal(bad.status, 400)
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }

  const store = await tempDir('sag2-sessions-')
  try {
    assert.equal(await readSessionSelection(store, 'session-a'), undefined)
    await writeSessionSelection(store, 'session-a', ['合同', 'default'])
    await writeSessionSelection(store, 'session-b', [])
    assert.deepEqual(await readSessionSelection(store, 'session-a'), ['合同', 'default'])
    assert.deepEqual(await readSessionSelection(store, 'session-b'), [])
    const saved = JSON.parse(await readFile(path.join(store, 'data', 'sessions.json'), 'utf8'))
    assert.deepEqual(saved.sessions['session-b'], [])
  } finally {
    await rm(store, { recursive: true, force: true })
  }
})

test('delete routes reject non-POST and malformed bodies without a runtime', async () => {
  const dir = await tempDir('sag2-delete-')
  const s = await makeServer({ sag2Home: dir })
  try {
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/documents/delete`)).status, 405)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries/delete`)).status, 405)
    const post = (url, body) => fetch(`http://127.0.0.1:${s.port}${url}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal((await post('/sag2-manager/documents/delete', { library: '', sourceId: 'x' })).status, 400)
    assert.equal((await post('/sag2-manager/documents/delete', { library: 'lib', sourceId: '' })).status, 400)
    assert.equal((await post('/sag2-manager/libraries/delete', { name: 'a/b' })).status, 400)
    assert.equal((await post('/sag2-manager/libraries/delete', { name: '' })).status, 400)
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})

test('mergeLibraries adds registered empty names and sorts case-insensitively', () => {
  const merged = mergeLibraries(
    [{ name: 'Beta', documents: 2, chunks: 7 }, { name: 'alpha', documents: 1, chunks: 3 }],
    ['Gamma', ' alpha '],
  )
  assert.deepEqual(merged.map((row) => row.name), ['alpha', 'Beta', 'Gamma'])
  assert.deepEqual(merged.find((row) => row.name === 'Beta'), { name: 'Beta', documents: 2, chunks: 7 })
  assert.deepEqual(merged.find((row) => row.name === 'Gamma'), { name: 'Gamma', documents: 0, chunks: 0 })
  assert.deepEqual(mergeLibraries(null, null), [])
})

test('resolveSag2Home honours an explicit sag2Home without probing', async () => {
  const dir = await tempDir('sag2-pin-')
  try {
    const resolved = resolveSag2Home({ sag2Home: dir })
    assert.deepEqual(resolved.tried, [path.resolve(dir)])
    assert.equal(resolved.home, path.resolve(dir))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

const posixOnly = process.platform === 'win32' ? 'the fake Python uses a POSIX shebang' : false

function fakePython(workerFails) {
  return [
    '#!/usr/bin/env python3',
    'import json, os, sys',
    'STATE = ' + JSON.stringify({
      ok: true,
      dbPath: 'fake/sag.db',
      libraries: [{ name: 'db-docs', documents: 2, chunks: 9 }],
      documents: [{ sourceId: 'db-docs/doc', title: 'doc', library: 'db-docs', chunks: 9 }],
    }),
    'args = " ".join(sys.argv)',
    'if "worker.py" in args:',
    workerFails ? '    sys.exit(3)' : '    pass',
    '    open(os.path.join(os.environ["SAG2_HOME"], ".worker-used"), "w").write("1")',
    '    for line in sys.stdin:',
    '        line = line.strip()',
    '        if not line:',
    '            continue',
    '        msg = json.loads(line)',
    '        op = msg.get("op")',
    '        if op == "state":',
    '            result = STATE',
    '        elif op == "ingest_file":',
    '            result = {"library": msg["args"]["library"], "title": "doc", "chunks": 3, "converter": "plain", "source_id": "x", "replaced": True}',
    '        else:',
    '            result = {"error": "unknown op " + str(op)}',
    '        print(json.dumps({"id": msg.get("id"), "ok": True, "result": result}), flush=True)',
    'elif "snapshot.py" in args:',
    '    open(os.path.join(os.environ["SAG2_HOME"], ".snapshot-used"), "w").write("1")',
    '    print(json.dumps(STATE))',
  ].join('\n')
}

async function homeWithScriptedPython(workerFails) {
  const dir = await tempDir('sag2-fakepy-')
  const bin = path.join(dir, '.venv', 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(path.join(bin, 'python'), fakePython(workerFails))
  await chmod(path.join(bin, 'python'), 0o755)
  return dir
}

async function exists(file) {
  try {
    await readFile(file)
    return true
  } catch {
    return false
  }
}

test('state and import are served by the resident worker', { skip: posixOnly }, async () => {
  const dir = await homeWithScriptedPython(false)
  const s = await makeServer({ sag2Home: dir })
  try {
    const register = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/libraries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '登记库' }),
    })
    assert.equal(register.status, 200)

    const state = await (await fetch(`http://127.0.0.1:${s.port}/sag2-manager/state`)).json()
    assert.equal(state.ok, true)
    assert.deepEqual(state.libraries.map((row) => row.name), ['db-docs', '登记库'])
    assert.equal(state.libraries.find((row) => row.name === '登记库').documents, 0)
    assert.deepEqual(state.documents, [{ sourceId: 'db-docs/doc', title: 'doc', library: 'db-docs', chunks: 9 }])
    assert.equal(await exists(path.join(dir, '.worker-used')), true)
    assert.equal(await exists(path.join(dir, '.snapshot-used')), false)

    const upload = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/import?library=${encodeURIComponent('合同')}&name=doc.md`, {
      method: 'POST',
      body: '# hello',
    })
    const result = await upload.json()
    assert.equal(upload.status, 200)
    assert.equal(result.ok, true)
    assert.equal(result.library, '合同')
    assert.equal(result.chunks, 3)
    assert.equal(result.replaced, true)
    assert.equal(result.converter, 'plain')
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})

test('state falls back to the one-shot snapshot when the worker cannot start', { skip: posixOnly }, async () => {
  const dir = await homeWithScriptedPython(true)
  const s = await makeServer({ sag2Home: dir })
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/sag2-manager/state`)
    const state = await res.json()
    assert.equal(res.status, 200)
    assert.equal(state.ok, true)
    assert.equal(state.libraries.some((row) => row.name === 'db-docs'), true)
    assert.equal(await exists(path.join(dir, '.snapshot-used')), true)
    assert.equal(await exists(path.join(dir, '.worker-used')), false)
  } finally {
    await stop(s)
    await rm(dir, { recursive: true, force: true })
  }
})
