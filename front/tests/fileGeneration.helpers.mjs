// 浏览器使用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
// 在新建隔离实例中调用一次 createImageProvider，再用 generateImages 在已保存原文的章节运行。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const studio = '/api/v1/studio'

async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}

export async function createImageProvider(client) {
  const id = randomUUID().slice(0, 8)
  const post = (path, body) => client.post(path, { data: body }).then(data)
  let fail = false
  let gate, download
  const images = ['blue', 'red'].map(color => execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1',
  ]))
  const calls = []
  const received = []
  const server = createServer(async (req, res) => {
    // 在读取正文前记录每次到达，包括下载、重试和未识别的请求。
    received.push(req.method + ' ' + req.url)
    if (req.url === '/second.png' && download) {
      download.started()
      await download.ready
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(images[1])
      return
    }
    let text = ''
    for await (const part of req) text += part
    calls.push({ path: req.url, body: JSON.parse(text) })
    if (gate) await gate
    if (res.destroyed || !server.listening) return
    if (fail) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'synthetic failure' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    const data = images.map(buffer => ({ b64_json: buffer.toString('base64') }))
    if (download) data[1] = { url: 'http://127.0.0.1:' + server.address().port + '/second.png' }
    res.end(JSON.stringify({ data }))
  })
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    await post('/api/v1/llm/providers', { id, name: id, provider_key: 'openai', api_key: 'synthetic',
      base_url: 'http://127.0.0.1:' + server.address().port })
    await post('/api/v1/llm/models', { id, name: 'gpt-image-1', category: 'image', provider_id: id })
    function holdRequests() {
      let release
      gate = new Promise(resolve => { release = resolve })
      return release
    }
    function holdSecondImage() {
      let release, started
      const ready = new Promise(resolve => { release = resolve })
      const requested = new Promise(resolve => { started = resolve })
      download = { ready, started }
      return { release, requested }
    }
    return { id, port: server.address().port, calls, received, images, holdRequests, holdSecondImage, failRequests: () => { fail = true }, close: () => server.close() }
  } catch (error) {
    server.close()
    throw error
  }
}

export async function generateImages({ client, web, page, id, chapter, modelId, failure = false }) {
  const query = '?project_id=' + id
  const canvas = await data(await client.post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID()))
  const path = studio + '/generation-canvases/' + canvas.id
  const card = { id: 'm', type: 'model.image', model_id: modelId,
    prompt: { segments: [{ id: 'p', kind: 'text', text: '红蓝两色' }] },
    config: { count: 2, target_ratio: '1:1', resolution_profile: 'standard' } }
  await data(await client.put(path + query, { data: { request_id: randomUUID(), expected_revision: canvas.revision,
    document: { ...canvas.document, cards: [...canvas.document.cards, card] } } }))
  const url = web + '/projects/' + id + '/chapters/' + chapter + '/canvases/' + canvas.id
  await page.goto(url)
  const detail = await openCanvasCard(page, 'm')
  await detail.getByRole('button', { name: '预检运行', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '运行预检' })
  const accepted = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes(path + '/runs?'))
  await dialog.getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
  const run = await accepted
  const receipt = await data(run)
  assert.ok(receipt.run_id)
  await detail.getByRole('region', { name: '本次运行', exact: true }).getByRole('status').filter({ hasText: failure ? '失败' : '已完成' }).waitFor()
  return { canvas, path, url, receipt, submission: run.request().postDataJSON() }
}
