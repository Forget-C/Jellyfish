import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createServer as createHttpServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer as createViteServer } from 'vite'
import { browserCleanup, browserOutput, browserStartupAttempts, captureBackend } from './browser-runtime.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-canvas-assistant-media-')
const specialists = process.env.CANVAS_ASSISTANT_ATTACHMENT_ONLY === 'specialists'
const apiPort = specialists ? '18681' : '8464'
const webPort = specialists ? 17681 : 4464
const api = 'http://127.0.0.1:' + apiPort
const canvases = api + '/api/v1/studio/generation-canvases'
const browserBase = 'http://127.0.0.1:' + webPort
const observed = []
let requestCount = 0
const delivery = ['delivery', 'pointer-delivery'].includes(process.env.CANVAS_ASSISTANT_ATTACHMENT_ONLY)
const delegation = specialists && await import('./canvasAssistantSpecialists.mjs')
const provider = createHttpServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = JSON.parse(Buffer.concat(chunks))
  requestCount++
  if (specialists) return delegation.respond(body, response)
  const { model, messages, stream } = body
  if (delivery) observed.push(messages)
  const hasSkill = messages.some(message => message.role === 'tool' && message.tool_call_id === 'review')
  if (!delivery && !hasSkill) observed.push(messages.filter(message => message.role === 'user').at(-1).content)
  if (stream) {
    const hasContext = messages.some(message => message.role === 'tool' && message.tool_call_id === 'read-context')
    const delta = delivery ? { role: 'assistant', content: '已核对本轮素材' } : model === 'browser-assistant-model'
      ? { role: 'assistant', content: '已比较参考素材 1 和 2' }
      : hasSkill
      ? { role: 'assistant', content: '素材 1 的前三秒有连续画面和音轨。建议保留现有节奏。第 5 秒超出素材范围，无法判断。' }
      : { role: 'assistant', tool_calls: [{ index: 0, id: hasContext ? 'review' : 'read-context', type: 'function',
        function: hasContext ? { name: 'load_canvas_skill', arguments: '{"skill_id":"footage-review"}' }
          : { name: 'read_canvas', arguments: '{}' } }] }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end('data: ' + JSON.stringify({
      id: 'review-reply', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop', delta }],
    }) + '\n\ndata: [DONE]\n\n')
    return
  }
  response.writeHead(200, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({
    id: 'media-reply', object: 'chat.completion', created: 1, model,
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '已比较参考素材 1 和 2' } }],
  }))
})
await new Promise((resolve, reject) => provider.once('error', reject).listen(0, '127.0.0.1', resolve))

const python = process.env.CANVAS_BROWSER_PYTHON
const backend = spawn(python || 'uv', [...(python ? [] : ['run', '--no-sync', 'python']), '-m', 'tests.generation_canvas_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: apiPort,
    CANVAS_BROWSER_ASSISTANT_PROVIDER: 'http://127.0.0.1:' + provider.address().port,
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_ASSISTANT_REVIEW: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  const attempts = browserStartupAttempts({
    CANVAS_BROWSER_DATABASE_URL: process.env.CANVAS_ASSISTANT_MYSQL_URL,
    CANVAS_BROWSER_MYSQL_STARTUP_MS: process.env.CANVAS_BROWSER_MYSQL_STARTUP_MS,
  })
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(canvases)).ok) { ready = true; break } } catch { /* Startup. */ }
    await delay(250)
  }
  assert.ok(ready)
  const response = await fetch(canvases, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '对话参考素材' }),
  })
  assert.ok(response.ok)
  const canvas = (await response.json()).data
  server = await createViteServer({
    root, cacheDir: join(output, 'vite'), server: { host: '127.0.0.1', port: webPort, strictPort: true, open: false, proxy: { '/api': api } },
  })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  if (process.env.CANVAS_ASSISTANT_ATTACHMENT_ONLY) {
    const warmup = await browser.newPage()
    await warmup.goto(browserBase + '/canvases')
    await warmup.close()
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(8000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGP8z0AYMBGhhmFUEQOdgwAAz+ABFyTybdUAAAAASUVORK5CYII=', 'base64')
  const uploadForm = new FormData()
  uploadForm.append('file', new Blob([png], { type: 'image/png' }), '文件库参考.png')
  const file = await fetch(api + '/api/v1/studio/files/upload', { method: 'POST', body: uploadForm })
  assert.ok(file.ok, await file.clone().text())

  if (specialists) await delegation.verify(page, canvas, api, browserBase)
  else if (process.env.CANVAS_ASSISTANT_ATTACHMENT_ONLY) {
    const { checkPendingAttachments } = await import('./canvasAssistantAttachments.mjs')
    await checkPendingAttachments({ page, canvas, api, browserBase, png, observed,
      libraryId: (await file.json()).data.id, delivery })
  } else await checkMedia(page, canvas, png)
} finally {
  await cleanup()
  provider.close()
}

async function checkMedia(page, canvas, png) {
  await page.goto(browserBase + '/canvases/' + canvas.id)
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const open = () => page.getByRole('button', { name: '打开画布助手', exact: true }).click()
  const add = panel.getByRole('button', { name: '添加素材或引用', exact: true })
  const upload = async file => {
    await add.click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: '上传素材' }).click()
    await (await chooser).setFiles(file)
  }
  await open()
  await upload({ name: '本地参考.png', mimeType: 'image/png', buffer: png })
  await panel.getByRole('button', { name: '移除 本地参考', exact: true }).waitFor()
  await panel.locator('.ant-attachment-list').getByText('本地参考', { exact: true }).waitFor()
  await add.click()
  await page.getByRole('menuitem', { name: '选择参考素材' }).click()
  const picker = page.getByRole('dialog', { name: '选择对话参考素材' })
  await picker.getByRole('button', { name: '文件库参考', exact: true }).click()
  await picker.waitFor({ state: 'hidden' })
  await panel.getByRole('button', { name: '移除 文件库参考', exact: true }).waitFor()
  await page.screenshot({ path: join(output, 'attached-desktop.png') })
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('请比较两张参考图')
  await panel.getByRole('button', { name: '发送消息' }).click()
  await panel.getByText('已比较参考素材 1 和 2', { exact: true }).waitFor()
  assert.equal(observed[0].filter(item => item.type === 'image_url').length, 2)
  const saved = (await (await fetch(canvases + '/' + canvas.id)).json()).data
  assert.deepEqual(saved.document, canvas.document)

  await page.reload()
  await open()
  const history = panel.getByRole('log')
  await history.getByRole('link', { name: '本地参考' }).waitFor()
  await history.getByRole('link', { name: '文件库参考' }).waitFor()
  assert.equal(await history.getByText('已读取图片', { exact: true }).count(), 2)
  await panel.getByRole('combobox', { name: '助手模型' }).click()
  await page.locator('.ant-select-item-option').getByText(/qwen3\.8-omni-flash.*可读连续画面及音轨/).click()
  const clip = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=128x128:r=10:d=3',
    '-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=16000:duration=3',
    '-c:v', 'libx264', '-bf', '0', '-threads', '1', '-c:a', 'aac',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
  await upload({ name: '声画样片.mp4', mimeType: 'video/mp4', buffer: clip })
  await panel.getByRole('button', { name: '移除 声画样片', exact: true }).waitFor()
  const beforeReview = requestCount
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('请审看声画是否同步，尤其是第 5 秒')
  await panel.getByRole('button', { name: '发送消息' }).click()
  await history.getByText('素材 1 的前三秒有连续画面和音轨。建议保留现有节奏。第 5 秒超出素材范围，无法判断。', { exact: true }).waitFor()
  await history.getByText(/已读取连续画面和音轨.*声画重合时段/).waitFor()
  const review = history.getByRole('article').filter({ hasText: '请审看声画是否同步，尤其是第 5 秒' })
  await review.getByRole('button', { name: '调用详情', exact: true }).click()
  await review.getByText('本轮使用的技能', { exact: true }).waitFor()
  await history.getByText(/成片审看/).waitFor()
  assert.ok(observed.at(-1).some(item => item.type === 'video_url'))
  const received = observed.at(-1).filter(item => item.type === 'text').map(item => item.text).join('\n')
  assert.match(received, /声画同步只能评价音轨与画面共同覆盖的已记录时段/)
  assert.match(received, /参考素材 1 .*声画样片/)
  assert.deepEqual((await (await fetch(canvases + '/' + canvas.id + '/runtime')).json()).data.runs, [])
  assert.deepEqual((await (await fetch(canvases + '/' + canvas.id)).json()).data.document, canvas.document)
  assert.equal(requestCount - beforeReview, 3)
  console.log('Ordinary review', canvas.id, requestCount - beforeReview)
  await add.waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: join(output, 'reference-history-narrow.png') })
  console.log('Assistant retains image references and displays the observed video and synchronized audio interval.')
}
