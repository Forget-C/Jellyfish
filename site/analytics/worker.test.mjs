import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { archive, handle } from './worker.mjs'
import { site, links } from './catalog.mjs'

function database() {
  const sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'))
  return {
    prepare(query) {
      const stmt = sql.prepare(query)
      return { bind: (...values) => ({ run: async () => stmt.run(...values) }) }
    },
    batch: statements => Promise.all(statements.map(stmt => stmt.run())),
    all: query => sql.prepare(query).all(),
  }
}

test('only configured routes, human GET clicks and same-origin site events count', async () => {
  const DB = database()
  const writes = []
  function call(path, method = 'GET', headers = {}) {
    return handle(new Request('https://metrics.example.org' + path, {
      method, headers: { 'user-agent': 'Mozilla', origin: site.origin, ...headers },
    }), { DB }, { waitUntil: p => writes.push(p) })
  }
  for (const [key, link] of Object.entries(links)) {
    assert.equal(call('/r/' + key, 'HEAD').headers.get('location'), link.url)
  }
  assert.equal(call('/r/constructor').status, 404)
  assert.equal(call('/r/unknown').status, 404)
  assert.equal(call('/r/ja-demo?url=https://example.org').headers.get('location'), links['ja-demo'].url)
  assert.equal(call('/r/ja-demo', 'GET', { purpose: 'prefetch' }).status, 302)
  call('/r/ja-demo', 'GET', { 'user-agent': 'Twitterbot' })
  assert.equal(call('/e/click/contact', 'POST', { origin: 'https://example.org' }).status, 403)
  assert.equal(call('/e/click/unknown', 'POST').status, 404)
  assert.equal(call('/e/impression/contact').status, 404)
  for (const action of ['click', 'impression', 'impression']) {
    assert.equal(call('/e/' + action + '/contact', 'POST').status, 204)
  }
  assert.equal(call('/web/view/docs', 'POST', { origin: 'https://example.org' }).status, 403)
  assert.equal(call('/web/view/raw-path', 'POST').status, 404)
  assert.equal(call('/web/view/docs').status, 404)
  for (const action of ['view', 'click', 'view']) {
    assert.equal(call('/web/' + action + '/docs', 'POST').status, 204)
  }
  call('/web/click/docs', 'POST', { 'user-agent': 'Googlebot' })
  await Promise.all(writes)
  assert.deepEqual(DB.all('SELECT section,views,clicks FROM site_daily').map(Object.values), [['docs',2,1]])
  const [readme, web] = DB.all('SELECT * FROM daily ORDER BY channel')
  assert.deepEqual([readme.language, readme.clicks, readme.impressions, readme.ctr_percent], ['ja', 1, null, null])
  assert.deepEqual([web.impressions, web.clicks, web.ctr_percent], [2, 1, 50])
})

test('refresh replaces overlapping days and snapshots, failed fetch leaves data intact', async () => {
  const DB = database()
  const env = { DB, TRAFFIC_TOKEN: 'test' }
  let count = 10
  const github = async url => {
    const kind = url.split('/').at(-1)
    const row = { count, uniques: 3, timestamp: '2026-01-01T00:00:00Z' }
    return Response.json(url.includes('/popular/') ? [{ ...row, path: '/test' }] : { [kind]: [row] })
  }
  await archive(env, github)
  count = 15
  await archive(env, github)
  await assert.rejects(archive(env, async () => new Response(null, { status: 403 })), /403/)
  assert.deepEqual(DB.all('SELECT * FROM traffic').map(Object.values), [['2026-01-01', 15, 3, 15, 3]])
  assert.deepEqual(DB.all('SELECT views FROM popular').map(r => r.views), [15, 15])
})

test('enable README links only after checks, preserving all three languages on failure', async t => {
  const { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { pathToFileURL } = await import('node:url')
  const root = mkdtempSync(tmpdir() + '/jellyfish-readme-')
  const script = root + '/site/analytics/readme.mjs'
  const files = ['README.md', 'docs/README.zh.md', 'docs/README.ja.md']
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(root + '/site/analytics', { recursive: true })
  mkdirSync(root + '/docs')
  for (const file of files) {
    const prefix = file === 'README.md' ? 'site/' : '../site/'
    const sponsor = '<a href="' + links['en-apimart'].url + '">'
    writeFileSync(root + '/' + file, [
      '[Start](#start) · [Development](docs/)',
      prefix + 'static/images/sea-letter/canvas-walkthrough.mp4',
      prefix + 'content/docs/guide/first-project.md',
      prefix + 'content/docs/getting-started/model-setup.md',
      sponsor, sponsor,
    ].join('\n'))
  }
  for (const path of ['site/analytics/readme.mjs', 'site/analytics/catalog.mjs']) {
    cpSync(new URL('../../' + path, import.meta.url), root + '/' + path)
  }
  const read = f => readFileSync(root + '/' + f, 'utf8')
  const before = files.map(read)
  const endpoint = 'https://metrics.example.org'
  const previous = process.argv[2]
  t.after(() => { process.argv[2] = previous })
  process.argv[2] = endpoint
  let live = false
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'HEAD')
    if (String(url).startsWith(endpoint)) return Response.redirect(links[url.split('/').at(-1)].url)
    return new Response(null, { status: live ? 200 : 404 })
  })
  await assert.rejects(import(pathToFileURL(script).href + '?offline'), /destination/)
  assert.deepEqual(files.map(read), before)
  live = true
  await import(pathToFileURL(script).href + '?live')
  for (const [index, lang] of ['en', 'zh', 'ja'].entries()) {
    const text = read(files[index])
    assert.equal(text.split(endpoint + '/r/' + lang + '-apimart').length, 3)
    for (const key of ['home', 'project', 'model', 'demo']) assert.ok(text.includes(endpoint + '/r/' + lang + '-' + key))
  }
})

test('published README links match the Worker catalog and language', () => {
  for (const lang of ['en', 'zh', 'ja']) {
    const path = lang === 'en' ? 'README.md' : 'docs/README.' + lang + '.md'
    const text = readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
    const keys = [...text.matchAll(/https:\/\/stats\.jellyfishai\.cc\/r\/([a-z0-9_-]+)/g)].map(m => m[1])
    assert.equal(keys.filter(k => k === lang + '-apimart').length, 2)
    for (const key of ['home', 'demo', 'project', 'model']) assert.ok(keys.includes(lang + '-' + key))
    for (const key of keys) assert.equal(links[key]?.language, lang)
  }
})
