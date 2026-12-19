import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, it } from 'node:test'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

/** Run the browser bundle against a tiny ModuleLoader and React stub. */
function loadClient() {
  let definition = null
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
    Fragment: 'Fragment',
  }
  const appended = []
  const document = {
    createElement: () => {
      const element = { attrs: {}, textContent: '', remove() {} }
      element.setAttribute = (key, value) => { element.attrs[key] = value }
      return element
    },
    head: { append(element) { appended.push(element) } },
  }
  const window = { __ModuleLoader__: { load(value) { definition = value } } }
  const context = { window, document, console, encodeURIComponent, fetch: async () => { throw new Error('no network in tests') } }
  vm.runInNewContext(source, context)
  assert.ok(definition, 'client bundle did not call __ModuleLoader__.load')
  const exports = definition.factory((name) => (name === 'react' ? React : {}))
  return { id: definition.id, exports, appended }
}

function collectText(node, out = []) {
  if (typeof node === 'string') out.push(node)
  else if (Array.isArray(node)) for (const item of node) collectText(item, out)
  else if (node && typeof node === 'object') {
    if (Array.isArray(node.children)) for (const child of node.children) collectText(child, out)
  }
  return out
}

function registered() {
  const { exports, appended } = loadClient()
  const records = []
  let appliedCount = 0
  exports.apply({
    effect(fn) { appliedCount += 1; return fn() },
    slots: {
      inject(_name, produce) { return produce() },
      register(options, component) { records.push({ options, component }); return () => {} },
    },
  })
  return { exports, records, appliedCount, appended }
}

describe('browser half', () => {
  it('loads itself under the package name', () => {
    assert.equal(loadClient().id, 'dsh-sag2-manager')
  })

  it('registers the settings section and the composer scope button', () => {
    const { records, appliedCount } = registered()
    assert.equal(records.length, 2)
    const section = records.find((entry) => entry.options.name === 'settings.section')
    const picker = records.find((entry) => entry.options.name === 'conversation.input.left')
    assert.ok(section, 'settings section missing')
    assert.ok(picker, 'composer scope button missing')
    assert.equal(section.options.id, 'sag2-manager')
    assert.equal(section.options.order, 60)
    assert.equal(section.options.label(), 'SAG2 知识库')
    assert.equal(typeof section.component, 'function')
    assert.equal(picker.options.id, 'sag2-session-knowledge')
    assert.equal(typeof picker.component, 'function')
    assert.ok(appliedCount >= 3, 'styles plus two slot registrations expected')
  })

  it('renders the settings section root with its controls', () => {
    const { records } = registered()
    const section = records.find((entry) => entry.options.name === 'settings.section')
    const tree = section.component({})
    assert.equal(tree.type, 'div')
    assert.equal(tree.props.className, 'kb')
    assert.equal(tree.props['data-sag2-manager'], true)
    const text = collectText(tree).join(' ')
    assert.match(text, /SAG2 知识库/)
    assert.match(text, /分区/)
    assert.match(text, /全部/)
    assert.match(text, /导入到：/)
    assert.match(text, /索引文件：/)
  })

  it('renders the composer scope button as a compact toggle', () => {
    const { records } = registered()
    const picker = records.find((entry) => entry.options.name === 'conversation.input.left')
    const tree = picker.component({ sessionId: 'session-abc' })
    assert.equal(tree.type, 'button')
    assert.equal(tree.props.className, 'kb-scope')
    assert.equal(typeof tree.props.onClick, 'function')
  })

  it('injects its own stylesheet with theme-aware tokens', () => {
    const { appended } = registered()
    assert.equal(appended.length, 1)
    assert.match(appended[0].textContent, /--dsw-alias-label-primary/)
    assert.match(appended[0].textContent, /prefers-reduced-motion/)
    assert.equal(appended[0].attrs['data-plugin'], 'dsh-sag2-manager')
  })
})
