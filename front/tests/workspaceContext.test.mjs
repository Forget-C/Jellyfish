import test from 'node:test'
import assert from 'node:assert/strict'
import { loadFrontendModule } from './load-frontend-module.mjs'

const { loadCurrentUser, rememberCanvas, storageKey } = await loadFrontendModule('../tests/workspaceContext.fixture')

test('recent canvases are project scoped and reject broken identities or kinds', async t => {
  const data = new Map()
  globalThis.localStorage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  t.after(() => { delete globalThis.localStorage })
  const opened = { chapterId: 'ch1', id: 'c1', kind: 'canvas' }
  rememberCanvas('p1', opened)
  assert.equal(data.size, 0, '身份未核实前不读写最近记录')
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(url.endsWith('/api/v1/users/me'))
    return Response.json({ code: 200, data: { tenant_id: 'studio', user_id: 'writer', display_name: 'Writer', is_tenant_admin: false } })
  })
  assert.equal((await loadCurrentUser()).user_id, 'writer')
  for (const value of ['null', 'bad', '[{"kind":"canvas"}]', '[{"chapterId":"ch1","id":"s1","kind":"unknown"}]']) {
    data.set(storageKey('p1'), value)
    rememberCanvas('p1', opened)
    rememberCanvas('p1', opened)
    assert.deepEqual(JSON.parse(data.get(storageKey('p1'))), [opened])
    assert.equal(data.get(storageKey('p2')), undefined)
  }
})
