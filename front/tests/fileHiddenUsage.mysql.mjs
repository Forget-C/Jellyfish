import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { chromium, request } from 'playwright'
import { createImageProvider } from './fileGeneration.helpers.mjs'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const id = randomUUID().slice(0, 8)
const client = await request.newContext({ baseURL: backend })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
// 低压缩 PNG 超过未使用大文件的默认下限，乙新增引用前后都满足大小条件。
const minimum = 10 * 1024 * 1024
const image = size => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=' + size,
  '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-compression_level', '0', '-'], { maxBuffer: 2 * minimum })
const sample = image('64x64')
const large = image('2048x2048')
assert.ok(large.length >= minimum)
const headers = { 'X-Synth-User': 'reader' }
const reader = await request.newContext({ baseURL: backend, extraHTTPHeaders: headers })
const other = await request.newContext({ baseURL: backend, extraHTTPHeaders: { 'X-Synth-Tenant': 'other' } })
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
page.setDefaultTimeout(12000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
const saved = await readFile(grants)
const hidden = randomUUID().slice(0, 8)
const chapter = hidden + '-secret'
const scope = '?project_id=' + hidden
const upload = (suffix, fields = {}, buffer = sample) => client.post(files + '/upload', { multipart: {
  project_id: id, file: { name: id + suffix + '.png', mimeType: 'image/png', buffer }, ...fields,
} }).then(data)
async function setRights(value) {
  await writeFile(grants + '.new', value)
  await rename(grants + '.new', grants)
}
let provider
try {
  provider = await createImageProvider(client)
  await setRights(JSON.stringify({ default: { reader: { [id]: 'read' } } }))
  for (const project of [id, hidden]) await post(studio + '/projects', { id: project, name: project, style: '真人都市' })
  const shared = await upload('-1', {}, large)
  const twin = await data(await other.post(files + '/upload', { multipart: {
    file: { name: id + '-1.png', mimeType: 'image/png', buffer: sample },
  } }))
  assert.equal(twin.name, shared.name)
  assert.notEqual(twin.id, shared.id)
  const twinPath = files + '/' + twin.id
  assert.ok((await (await other.get(twinPath + '/download')).body()).equals(sample))
  for (const session of [client, reader]) {
    for (const suffix of ['', '/thumbnail', '/download']) {
      assert.equal((await session.get(twinPath + suffix)).status(), 404)
    }
    // 管理员删除不可见文件沿用缺失原件的幂等响应。另由原租户重读，排除实际受理。
    const denied = await session.delete(twinPath)
    const missing = await session.delete(files + '/' + randomUUID().replaceAll('-', ''))
    assert.equal(denied.status(), missing.status())
    assert.deepEqual(await denied.json(), await missing.json())
  }
  // 先登记尚无对应卡片的来源，再经画布正式保存补齐依据。
  const local = id + '-chapter'
  await post(studio + '/chapters', { id: local, project_id: id, index: 1, title: local, raw_text: '开场。' })
  const query = '?project_id=' + id
  const canvas = await post(studio + '/chapters/' + local + '/canvases' + query + '&request_id=' + randomUUID())
  const unknown = await upload('-2', { usage_kind: 'canvas_content', source_ref: canvas.id + ':restored' })
  const idle = await upload('-3')
  const ids = [shared.id, unknown.id, idle.id]
  console.log({ unknown: unknown.id, idle: idle.id })
  const path = files + '/' + shared.id
  await data(await client.put(path + '/projects/' + hidden + '?request_id=' + randomUUID()))
  await post(studio + '/chapters', { id: chapter, project_id: hidden, index: 1, title: chapter, raw_text: '开场。' })
  const create = () => post(studio + '/chapters/' + chapter + '/canvases' + scope + '&request_id=' + randomUUID())
  const first = await create()
  const second = await create()
  const target = canvas => studio + '/generation-canvases/' + canvas.id + scope
  const privateInput = '仅乙可见-' + randomUUID()
  const use = (canvas, cards) => client.put(target(canvas), { data: {
    request_id: randomUUID(), expected_revision: canvas.revision, document: { ...canvas.document,
      cards: [...canvas.document.cards, { id: 'notes', type: 'content.text', text: privateInput },
        ...cards.map(key => ({ id: key, type: 'content.image', file_id: shared.id }))] },
  } }).then(data)
  console.log({ id, hidden, shared: shared.id, first: first.id, second: second.id })
  const observe = async expected => {
    const actual = []
    for (const canvas of [first, second]) {
      const { document } = await get(target(canvas))
      for (const card of document.cards) {
        if (card.file_id === shared.id) actual.push(card.id)
      }
    }
    assert.deepEqual(actual.sort(), expected)
    const detail = await get(path)
    assert.equal(detail.usage_count, expected.length)
    assert.deepEqual(detail.canvas_locations.map(row => row.card_id).sort(), expected)
    const matches = await get(files + query + '&q=' + id + '&usage_status=unused&min_size_bytes=' + minimum)
    assert.deepEqual(matches.items.map(row => row.id), expected.length ? [] : [shared.id])
    const view = await data(await reader.get(path))
    assert.equal(view.read_basis, 'project')
    assert.equal(view.can_request_deletion, false)
    assert.equal(view.deletion_project_id, null)
    assert.equal(view.usage_count, null)
    assert.equal(view.visible_usage_count, 0)
    assert.equal(view.usage_status, 'unknown')
    assert.deepEqual(view.canvas_locations, [])
    assert.deepEqual(Object.keys(view.projects), [id])
    const snapshot = [view]
    const original = await reader.get(path + '/download')
    assert.equal(original.status(), 200)
    assert.ok((await original.body()).equals(large))
    for (const suffix of ['', '?project_id=' + id]) {
      snapshot.push(await data(await reader.get(files + '/filters/positions' + suffix)))
      const list = params => reader.get(files + suffix, { params: { q: id, order: 'name', ...params } }).then(data)
      for (const page of [1, 2, 3, 4]) {
        const result = await list({ page, page_size: 1 })
        assert.equal(result.pagination.total, 3)
        assert.deepEqual(result.items.map(row => row.id), ids.slice(page - 1, page))
        snapshot.push(result)
      }
      const descending = await list({ is_desc: true })
      assert.deepEqual(descending.items.map(row => row.id), [...ids].reverse())
      snapshot.push(descending)
      for (const filter of [
        { chapter_id: chapter }, { canvas_id: first.id }, { canvas_id: second.id },
        { usage_status: 'unused' }, { usage_status: 'history' }, { usage_status: 'in_use' },
        { shortcut: 'deleted_card' }, { shortcut: 'unselected' },
        { usage_status: 'unused', min_size_bytes: minimum },
      ]) {
        const result = await list(filter)
        assert.equal(result.pagination.total, 0)
        assert.deepEqual(result.items, [])
        snapshot.push(result)
      }
    }
    for (const response of [await reader.get(target(first)), await reader.get(target(second)),
      await reader.delete(path), await reader.delete(path + query), await reader.get(files + '/filters/positions' + scope)]) {
      assert.ok([403, 404].includes(response.status()), await response.text())
      snapshot.push([response.status(), await response.json()])
    }
    for (const secret of [privateInput, twin.id, hidden, first.id, second.id, 'secret1', 'secret2', 'secret3']) {
      assert.ok(!JSON.stringify(snapshot).includes(secret), secret)
    }
    return snapshot
  }
  const pending = files + '/' + unknown.id
  const unrelated = files + '/' + idle.id
  const verifyProtection = async () => {
    const unresolved = await get(pending)
    assert.equal(unresolved.usage_status, 'unknown')
    assert.equal(unresolved.usage_count, null)
    assert.equal(unresolved.can_request_deletion, false)
    assert.equal(unresolved.deletion_project_id, null)
    for (const suffix of ['', query]) assert.equal((await client.delete(pending + suffix)).status(), 409)
    assert.deepEqual(await get(pending), unresolved)
    const free = await get(unrelated)
    assert.equal(free.usage_status, 'unused')
    assert.equal(free.usage_count, 0)
    assert.equal(free.deletion_project_id, id)
  }
  await verifyProtection()
  const preview = async url => {
    await page.goto(url)
    await page.getByRole('button', { name: new RegExp('预览' + id + '-1') }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('#' + shared.id, { exact: true }).first().waitFor()
    for (const label of ['读取依据 · 项目权限', '使用情况未核清', '暂不可删除文件']) {
      await dialog.getByText(label, { exact: true }).first().waitFor()
    }
    await page.waitForLoadState('networkidle')
    assert.equal(await dialog.locator('a[href*="/canvases/"]').count(), 0)
    assert.equal(await dialog.getByRole('button', { name: /删除文件/ }).count(), 0)
    const html = await dialog.innerHTML()
    for (const secret of [privateInput, twin.id, hidden, first.id, second.id]) assert.ok(!html.includes(secret))
    return dialog.innerText()
  }
  const urls = [web + '/files', web + '/projects/' + id + '?tab=files']
  const initial = []
  for (const url of urls) initial.push(await preview(url))
  const before = await observe([])
  await use(first, ['secret1'])
  assert.deepEqual(await observe(['secret1']), before)
  for (const [i, url] of urls.entries()) assert.equal(await preview(url), initial[i])
  await use(second, ['secret2', 'secret3'])
  assert.deepEqual(await observe(['secret1', 'secret2', 'secret3']), before)
  for (const [i, url] of urls.entries()) assert.equal(await preview(url), initial[i])
  await verifyProtection()
  for (const suffix of ['', query]) assert.equal((await client.delete(path + suffix)).status(), 409)
  const current = await get(target(first))
  assert.ok(current.document.cards.some(card => card.text === privateInput))
  await data(await client.put(target(first), { data: {
    request_id: randomUUID(), expected_revision: current.revision,
    document: { ...current.document, cards: current.document.cards.filter(card => card.id !== 'secret1') },
  } }))
  assert.deepEqual(await observe(['secret2', 'secret3']), before)
  assert.equal((await client.delete(path)).status(), 409)
  const unused = () => get(files + query + '&q=' + id + '&usage_status=unused')
  assert.deepEqual((await unused()).items.map(row => row.id), [idle.id])
  await data(await client.put(studio + '/generation-canvases/' + canvas.id + query, { data: {
    request_id: randomUUID(), expected_revision: canvas.revision, document: { ...canvas.document,
      cards: [...canvas.document.cards, { id: 'restored', type: 'content.image', file_id: unknown.id }] },
  } }))
  const restored = await get(pending)
  assert.equal(restored.usage_count, 1)
  assert.equal(restored.usage_status, 'in_use')
  assert.deepEqual(restored.canvas_locations.map(row => row.card_id), ['restored'])
  assert.deepEqual((await unused()).items.map(row => row.id), [idle.id])
  const final = await get(path)
  assert.equal(final.usage_count, 2)
  assert.deepEqual(final.canvas_locations.map(row => row.card_id).sort(), ['secret2', 'secret3'])
  await page.goto(urls[1])
  await page.getByRole('button', { name: new RegExp('预览' + id + '-2') }).first().click()
  const link = page.getByRole('dialog').locator('a[href*="/canvases/"]')
  const opened = page.waitForEvent('popup')
  await link.click()
  const destination = await opened
  await destination.locator('[data-card-id="restored"]').waitFor()
  assert.ok(destination.url().includes(canvas.id + '?card=restored'))
  for (const file of ids) {
    const download = await reader.get(files + '/' + file + '/download')
    assert.equal(download.status(), 200)
    assert.ok((await download.body()).equals(file === shared.id ? large : sample))
  }
  assert.ok((await (await other.get(twinPath + '/download')).body()).equals(sample))
  assert.deepEqual(provider.calls, [])
  console.log('same name, other tenant', twin.id, 'model requests', provider.calls.length)
  console.log('hidden uses 0 → 1 → 3 → 2, restored registration and original downloads verified', large.length)
} finally {
  await setRights(saved)
  await browser.close()
  provider?.close()
  await other.dispose()
  await reader.dispose()
  await client.dispose()
}
