// Use tests.support.file_media_access with a fresh synth database and bucket on
// 33281/39281. Serve the API on 51281 and Vite with /api proxy on 41281.
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { openCanvasCard, openCardList, renameFreeCanvas } from './generationCanvasWorkbench.browser-helpers.mjs'

const studio = '/api/v1/studio'
const canvases = studio + '/generation-canvases'
const baseURL = 'http://127.0.0.1:41281'
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const calls = []
const provider = createServer((request, response) => {
  calls.push(request.url)
  response.writeHead(400).end()
})
try {
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve))
  const page = await browser.newPage({ baseURL })
  page.setDefaultTimeout(12000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const providerId = randomUUID().slice(0, 8)
  await data(await page.request.post('/api/v1/llm/providers', { data: {
    id: providerId, name: providerId, provider_key: 'openai', api_key: 'synthetic',
    base_url: 'http://127.0.0.1:' + provider.address().port,
  } }))
  await data(await page.request.post('/api/v1/llm/models', { data: {
    id: providerId, name: 'gpt-4o-mini', category: 'text', provider_id: providerId,
  } }))
  const tasks = async () => (await data(await page.request.get('/api/v1/film/tasks'))).items
  assert.deepEqual(await tasks(), [])
  const unexpected = []
  page.on('request', req => {
    const path = new URL(req.url()).pathname
    if (req.method() === 'POST' && path.startsWith('/api/') && path !== canvases) unexpected.push(path)
  })
  await page.goto('/')
  await page.locator('a[href="/canvases"]').first().click()
  await page.getByRole('button', { name: /新建画布/ }).click()
  await page.waitForURL(/\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  const path = canvases + '/' + id
  await openCardList(page, '模型生成')
  await page.getByRole('button', { name: '文本生成卡', exact: true }).click()
  const body = '傍晚，河面上映着最后一束光。'
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' &&
    new URL(r.url()).pathname.endsWith('/' + id) && r.request().postData().includes(body))
  await page.getByRole('textbox', { name: '模型正文', exact: true }).fill(body)
  const receipt = await data(await saved)
  assert.equal(receipt.canvas_id, id)
  const reader = await browser.newContext({ baseURL })
  const read = async () => data(await reader.request.get(path))
  const first = await read()
  assert.equal(first.revision, receipt.revision)
  assert.equal(first.document.cards.length, 1)
  const [card] = first.document.cards
  assert.equal(card.type, 'model.text')
  assert.equal(card.prompt.segments[0].text, body)
  assert.equal(await page.getByRole('button', { name: /^(上一镜|下一镜|镜头列表)$/ }).count(), 0)

  const project = randomUUID().slice(0, 8)
  const chapter = project + '-ch'
  await data(await page.request.post(studio + '/projects', { data: { id: project, name: project, style: '真人都市' } }))
  await data(await page.request.post(studio + '/chapters', { data: {
    id: chapter, project_id: project, title: project, index: 1, raw_text: body,
  } }))
  const other = await data(await page.request.post(studio + '/chapters/' + chapter + '/canvases', {
    params: { project_id: project, request_id: randomUUID() },
  }))
  const name = other.document.name
  await renameFreeCanvas(page, name)
  const second = project + '-second'
  await data(await page.request.post(studio + '/projects', { data: { id: second, name: second, style: '真人都市' } }))
  for (const current of [project, second]) {
    await page.goto('/')
    await page.locator('a[href="/projects/' + current + '"]').first().click()
    await page.waitForURL(url => url.pathname === '/projects/' + current)
    await page.getByText(current, { exact: true }).first().waitFor()
  }
  await page.locator('a[href="/canvases"]').first().click()
  const search = page.waitForResponse(r => {
    const url = new URL(r.url())
    return url.pathname === canvases && url.searchParams.get('q') === name
  })
  await page.getByRole('textbox', { name: '搜索画布' }).fill(name)
  await data(await search)
  await page.getByRole('link', { name: new RegExp(name) }).click()
  await page.waitForURL('/canvases/' + id)
  await openCanvasCard(page, card.id)
  assert.equal(await page.getByRole('textbox', { name: '模型正文', exact: true }).innerText(), body)
  const reopened = await read()
  assert.equal(reopened.document.name, name)
  assert.deepEqual(reopened.document.cards, [card])
  for (const value of [reopened.project_id, reopened.document.project_id, reopened.scene,
    reopened.document.fixed_source, reopened.document.storyboard]) assert.ok(value == null)
  for (const extraHTTPHeaders of [{ 'X-Synth-User': 'reader' }, { 'X-Synth-Tenant': 'other' }]) {
    const denied = await browser.newContext({ baseURL, extraHTTPHeaders })
    for (const params of [{}, { q: name }]) {
      const list = await data(await denied.request.get(canvases, { params }))
      assert.ok(!JSON.stringify(list).includes(id))
      assert.ok(!JSON.stringify(list).includes(name))
    }
    assert.equal((await denied.request.get(path)).status(), 404)
  }
  assert.deepEqual(unexpected, [])
  assert.deepEqual(await tasks(), [])
  assert.deepEqual(calls, [])
  console.log({ project, second, calls, receipt, chapterCanvas: other.id, revision: reopened.revision })
} finally {
  provider.close()
  await browser.close()
}
