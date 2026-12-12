import test from 'node:test'
import assert from 'node:assert/strict'
import { loadSource } from './directing-fixtures.mjs'

const { chapterLocation, readChapterBrowse, saveChapterBrowse } = await loadSource('chapterNavigation')
test('chapter identity opens its canvas drawer', () => {
  assert.equal(chapterLocation('p1', 'ch1'), '/projects/p1?tab=chapters&canvases=ch1')
})

test('chapter browsing stays isolated and tolerates damaged or unavailable storage', () => {
  const values = new Map()
  globalThis.sessionStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
  try {
    saveChapterBrowse('p1', 'ch1', { query: '门', top: 1200, sourceTop: 450 })
    saveChapterBrowse('p1', '', { query: '第十章', page: 11 })
    assert.equal(readChapterBrowse('p1', 'ch1').query, '门')
    assert.equal(readChapterBrowse('p1', 'ch1').sourceTop, 450)
    assert.equal(readChapterBrowse('p1').page, 11)
    assert.equal(readChapterBrowse('p1').query, '第十章')
    assert.equal(readChapterBrowse('p2', 'ch1').query, undefined)
    assert.equal(readChapterBrowse('p1', 'ch2').top, undefined)
    values.set('chapter-browse:["p1","ch1"]', '{broken')
    assert.deepEqual(readChapterBrowse('p1', 'ch1'), {})
    values.set('chapter-browse:["p1","ch1"]', '{"top":-1,"query":12,"page":0,"sequence":12}')
    assert.equal(readChapterBrowse('p1', 'ch1').top, undefined)
    assert.equal(readChapterBrowse('p1', 'ch1').query, undefined)
    assert.equal(readChapterBrowse('p1', 'ch1').page, undefined)
    globalThis.sessionStorage = { getItem: () => { throw Error('blocked') }, setItem: () => { throw Error('blocked') } }
    assert.doesNotThrow(() => saveChapterBrowse('p1', 'ch1', { query: '仍可操作' }))
    assert.deepEqual(readChapterBrowse('p1', 'ch1'), {})
  } finally { delete globalThis.sessionStorage }
})
