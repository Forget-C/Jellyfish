// 复用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const id = randomUUID().slice(0, 8)
const chapter = id + '-chapter'
const client = await request.newContext({ baseURL: backend })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(15000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
let provider
try {
  provider = await createImageProvider(client)
  const { calls, images } = provider
  await post(studio + '/projects', { id, name: id, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
  const query = '?project_id=' + id
  const initial = (await get(files)).pagination.total
  const options = { client, web, page, id, chapter, modelId: provider.id }
  const { canvas } = await generateImages(options)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/images/generations')
  assert.equal(calls[0].body.n, 2)
  assert.equal(calls[0].body.prompt, '红蓝两色')
  const items = (await get(files + query)).items
  assert.equal(items.length, 2)
  assert.equal((await get(files)).pagination.total, initial + 2)
  assert.equal(new Set(items.map(item => item.id)).size, 2)
  console.log(id, canvas.id, items.map(item => item.id))
  for (const item of items) {
    const detail = await get(files + '/' + item.id)
    assert.ok(Date.parse(item.generated_at))
    assert.equal(detail.generated_at, item.generated_at)
    assert.equal(detail.size_bytes, item.size_bytes)
    assert.equal(item.size_bytes, (await (await client.get(files + '/' + item.id + '/download')).body()).length)
  }
  const upload = async (buffer, name, mimeType) => data(await client.post(files + '/upload', {
    multipart: { project_id: id, usage_kind: 'upload', file: { buffer, name, mimeType } },
  }))
  const copy = await upload(images[0], id + '.png', 'image/png')
  const zero = await upload(Buffer.alloc(0), id + '-zero.wav', 'audio/wav')
  const list = params => get(files + '?' + new URLSearchParams({ project_id: id, ...params }))
  assert.deepEqual((await list({ max_size_bytes: 0 })).items.map(row => row.id), [zero.id])
  assert.equal((await get(files + '/' + zero.id)).size_bytes, 0)
  assert.equal((await get(files + '/' + copy.id)).generated_at, undefined)
  const from = items.map(item => item.generated_at).sort()
  const sizes = items.map(item => item.size_bytes)
  const bounds = { generated_from: from[0], generated_until: from[1], min_size_bytes: Math.min(...sizes), max_size_bytes: Math.max(...sizes) }
  for (const is_desc of [true, false]) {
    const bySize = await list({ order: 'size_bytes', is_desc, page_size: 1, page: is_desc ? 4 : 1 })
    assert.equal(bySize.pagination.total, 4)
    assert.equal(bySize.items[0].id, zero.id)
    const byTime = await list({ order: 'generated_at', is_desc })
    assert.deepEqual(byTime.items.map(item => item.generated_at), [
      ...(is_desc ? [...from].reverse() : from), undefined, undefined,
    ])
    assert.deepEqual(byTime.items.slice(2).map(item => item.id), [copy.id, zero.id].sort())
    const seen = []
    for (const page of [1, 2]) {
      const result = await list({ ...bounds, order: 'name', is_desc, page_size: 1, page })
      assert.equal(result.pagination.total, 2)
      seen.push(result.items[0].name)
    }
    const names = items.map(item => item.name).sort()
    assert.deepEqual(seen, is_desc ? names.reverse() : names)
  }
  assert.equal((await list({ ...bounds, max_size_bytes: 0, min_size_bytes: 0 })).pagination.total, 0)
  for (const params of ['min_size_bytes=-1', 'max_size_bytes=0&min_size_bytes=1', 'generated_until=bogus', 'generated_from=2026-01-01T00:00:00Z&generated_until=2025-01-01T00:00:00Z']) {
    assert.equal((await client.get(files + '?' + params)).status(), 422)
  }
  const second = id + '-other'
  await post(studio + '/projects', { id: second, name: second, style: '真人都市' })
  const first = items[0]
  const target = files + '/' + first.id
  await data(await client.put(target + '/projects/' + second, { params: { request_id: randomUUID() } }))
  await data(await client.patch(target, { data: { name: id + '-renamed' } }))
  assert.equal((await get(target)).generated_at, first.generated_at)
  await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [second]: 'read' } } }))
  await rename(grants + '.new', grants)
  const reader = await request.newContext({ baseURL: backend, extraHTTPHeaders: { 'X-Synth-User': 'reader' } })
  try {
    assert.equal((await data(await reader.get(target))).generated_at, undefined)
    const restricted = await data(await reader.get(files, { params: { order: 'generated_at' } }))
    assert.deepEqual(restricted.items.map(row => [row.id, row.generated_at]), [[first.id, undefined]])
    assert.equal((await data(await reader.get(files, { params: bounds }))).pagination.total, 0)
    assert.equal((await data(await reader.get(files, { params: { min_size_bytes: first.size_bytes } }))).pagination.total, 1)
  } finally {
    await reader.dispose()
  }
  for (const entry of [web + '/projects/' + id + '?tab=files', web + '/files']) {
    await page.goto(entry)
    await page.getByRole('button', { name: '时间与大小' }).click()
    await page.getByRole('combobox', { name: '文件排序' }).click()
    await page.locator('.ant-select-item-option-content:visible').filter({ hasText: '文件大小升序' }).click()
    await page.getByRole('button', { name: '应用筛选' }).click()
    const smallest = page.getByRole('button', { name: '预览' + zero.name, exact: true })
    await smallest.waitFor()
    assert.equal(await page.getByRole('button', { name: /^预览/ }).first().getAttribute('aria-label'), '预览' + zero.name)
    await smallest.click()
    await page.getByRole('dialog').getByText('文件大小 0 B', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '时间与大小' }).click()
    await page.getByRole('combobox', { name: '文件排序' }).click()
    await page.locator('.ant-select-item-option-content:visible').filter({ hasText: '生成时间降序' }).click()
    await page.getByLabel('生成起始时间').fill(from[0].slice(0, 19))
    await page.getByLabel('生成结束时间').fill(from[1].slice(0, 19))
    await page.getByLabel('最小字节数').fill(String(bounds.min_size_bytes))
    await page.getByLabel('最大字节数').fill(String(bounds.max_size_bytes))
    const ordered = page.waitForResponse(response => response.url().includes('order=generated_at&is_desc=true'))
    await page.getByRole('button', { name: '应用筛选' }).click()
    await ordered
    const preview = name => page.getByRole('button', { name: '预览' + name, exact: true })
    await preview(id + '-renamed').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(first.size_bytes + ' B', { exact: false }).waitFor()
    await dialog.getByText(first.generated_at.slice(0, 19).replace('T', ' '), { exact: false }).waitFor()
    await page.keyboard.press('Escape')
    await preview(copy.name).waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '清除筛选' }).click()
    await preview(zero.name).waitFor()
    await preview(copy.name).click()
    await dialog.getByText('生成时间未知').waitFor()
    await page.reload()
    await preview(copy.name).waitFor()
  }
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '56', '-f', 'wav', 'pipe:1'], { maxBuffer: 12 * 1024 * 1024 })
  const large = await upload(audio, id + '-large.wav', 'audio/wav')
  assert.deepEqual((await list({ min_size_bytes: 10485760, usage_status: 'unused' })).items.map(row => row.id), [large.id])
  for (const entry of [web + '/projects/' + id + '?tab=files', web + '/files']) {
    await page.goto(entry)
    await page.getByRole('combobox', { name: '按使用状态筛选' }).click()
    await page.locator('.ant-select-item-option-content:visible').filter({ hasText: '未使用大文件' }).click()
    await page.getByRole('button', { name: '预览' + large.name, exact: true }).waitFor()
    await page.getByRole('button', { name: '预览' + copy.name, exact: true }).waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '时间与大小' }).click()
    assert.equal(await page.getByLabel('最小字节数').inputValue(), '10485760')
  }
  const sizesToCheck = [[1920,1080], [1440,900], [1366,768], [1024,768], [1024,440],
    [390,844], [375,768], [767,800], [768,800], [683,384]]
  for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
    const layout = await browser.newPage({ locale, hasTouch: true })
    layout.setDefaultTimeout(8000)
    await layout.addInitScript(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    for (const entry of [web + '/files', web + '/projects/' + id + '?tab=files']) {
      await layout.goto(entry)
      const button = layout.getByRole('button', { name: /时间与大小|Time and size/ })
      const modal = layout.getByRole('dialog')
      for (const [width, height] of sizesToCheck) {
        await layout.setViewportSize({ width, height })
        if (width < 768) await button.tap()
        else await button.press('Enter')
        await modal.getByRole('button', { name: /应用筛选|Apply filters/ }).click({ trial: true })
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        assert.ok(await layout.locator('body').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await layout.keyboard.press('Escape')
        await modal.waitFor({ state: 'hidden' })
      }
    }
    console.log(locale, theme, '10 layouts, both directories')
    await layout.close()
  }
  assert.equal(calls.length, 1)
} finally {
  await browser.close()
  await client.dispose()
  await provider?.close()
}
