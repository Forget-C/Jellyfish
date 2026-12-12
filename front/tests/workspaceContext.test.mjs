import test from 'node:test'
import assert from 'node:assert/strict'
import { loadFrontendModule } from './load-frontend-module.mjs'

const { rememberCanvas, storageKey } = await loadFrontendModule('pages/aiStudio/project/ProjectWorkbench/recentCanvas')

test('recent canvases are project scoped and reject broken identities or kinds', t => {
  const data = new Map()
  globalThis.localStorage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  t.after(() => { delete globalThis.localStorage })
  const opened = { chapterId: 'ch1', id: 'c1', kind: 'canvas' }
  for (const value of ['null', 'bad', '[{"kind":"canvas"}]', '[{"chapterId":"ch1","id":"s1","kind":"unknown"}]']) {
    data.set(storageKey('p1'), value)
    rememberCanvas('p1', opened)
    rememberCanvas('p1', opened)
    assert.deepEqual(JSON.parse(data.get(storageKey('p1'))), [opened])
    assert.equal(data.get(storageKey('p2')), undefined)
  }
})
