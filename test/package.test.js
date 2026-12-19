import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const read = (file) => readFileSync(path.join(root, file), 'utf8')

describe('package manifest', () => {
  it('has the expected identity, version and exports', () => {
    assert.equal(manifest.name, 'dsh-sag2-manager')
    assert.equal(manifest.version, '1.1.0')
    assert.equal(manifest.type, 'module')
    assert.equal(manifest.author, 'liuwei1019')
    assert.equal(manifest.license, 'MIT')
    assert.equal(manifest.main, 'lib/index.js')
    assert.equal(manifest.exports['.'], './lib/index.js')
    assert.equal(manifest.exports['./client'], './lib/client.js')
    assert.match(manifest.repository.url, /liuwei1019\/dsh-sag2-manager/)
    assert.match(manifest.homepage, /liuwei1019\/dsh-sag2-manager/)
  })

  it('lists every runtime file in files[] and each one exists on disk', () => {
    const required = [
      'lib/index.js', 'lib/client.js',
      'backend/bridge.py', 'backend/store.py', 'backend/worker.py',
      'backend/snapshot.py', 'backend/bootstrap.py', 'backend/requirements.txt',
      'backend/vendor/sag2/scripts/sag2.py', 'backend/vendor/sag2/LICENSE',
      'cordis.patch.yml', 'README.md', 'LICENSE', 'CHANGELOG.md',
      'THIRD_PARTY_NOTICES.md', 'assets/icon-180.png',
    ]
    for (const file of required) {
      assert.ok(existsSync(path.join(root, file)), file + ' is missing on disk')
      const covered = manifest.files.some((entry) => file === entry || file.startsWith(entry.replace(/\/$/, '') + '/'))
      assert.ok(covered, file + ' is not covered by files[]')
    }
  })

  it('declares the bundle patch and the web client entry', () => {
    assert.deepEqual(manifest.dsh.bundle, { patch: './cordis.patch.yml' })
    assert.equal(manifest.dsh.client.platform, 'web')
    assert.deepEqual(manifest.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings'])
    const patch = read('cordis.patch.yml')
    assert.match(patch, /name: 'dsh-sag2-manager'/)
    assert.match(patch, /id: sag2-manager/)
  })

  it('registers the browser module under the package name', () => {
    const client = read('lib/client.js')
    assert.match(client, /id: 'dsh-sag2-manager'/)
    assert.doesNotMatch(client, /@local\//)
  })

  it('keeps the project licence to its author and records the third-party vendor', () => {
    const licence = read('LICENSE')
    assert.match(licence, /Copyright \(c\) 2026 liuwei1019/)
    assert.equal((licence.match(/Copyright/g) || []).length, 1)
    assert.match(read('backend/vendor/sag2/LICENSE'), /Zleap Team/)
    assert.match(read('THIRD_PARTY_NOTICES.md'), /Zleap Team/)
  })
})
