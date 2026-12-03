import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { openDesignAssociation, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-sound-')
const api = 'http://127.0.0.1:8291', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_images_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8291' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(base)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready, 'isolated backend ready')
  writeFileSync(join(output, 'openapi.json'), JSON.stringify(await (await fetch(`${api}/openapi.json`)).json()))
  server = await createServer({ root, server: { host: '127.0.0.1', port: 4291, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const wav = Buffer.alloc(16044)
  wav.write('RIFF', 0); wav.writeUInt32LE(16036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40)
  const upload = new FormData(); upload.append('project_id', 'canvas-project'); upload.append('usage_kind', 'generation_upload'); upload.append('file', new Blob([wav], { type: 'audio/wav' }), 'rain.wav')
  const audio = (await (await fetch(`${api}/api/v1/studio/files/upload`, { method: 'POST', body: upload })).json()).data
  const canvas = await createStoryboardCanvas(base, '对白声音')
  const document = { ...canvas.document, cards: [
    { id: 'person', type: 'reference.character', object_id: 'alice', name: '小雪' },
    { id: 'line', type: 'direction.dialogue', dialogue_id: 'line-1' },
    { id: 'sound', type: 'direction.sound' },
    { id: 'audio', type: 'content.audio', file_id: audio.id },
    { id: 'consumer', type: 'model.image', model_id: 'canvas-image-model', config: { count: 3 } },
    { id: 'act', type: 'direction.performance', physical_action: { text: '转头', state: 'proposal' } }],
    edges: [{ id: 'audio', source_card: 'audio', source_port: 'audio', target_card: 'sound', target_port: 'audio_example' },
      { id: 'design', source_card: 'sound', source_port: 'text', target_card: 'consumer', target_port: 'text' }, { id: 'speaker', source_card: 'person', source_port: 'object', target_card: 'line', target_port: 'speaker' },
      { id: 'basis', source_card: 'line', source_port: 'dialogue', target_card: 'act', target_port: 'dialogue_basis' }],
    input_order: { sound: { audio_example: ['audio'] }, consumer: { text: ['design'] }, line: { speaker: ['speaker'] }, act: { dialogue_basis: ['basis'] } } }
  const seeded = await fetch(storyboardCanvasApi(base, canvas.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: 'seed', expected_revision: 0, document: withFixedSource(canvas, document) }) })
  assert.ok(seeded.ok, await seeded.text())
  await page.goto(`http://127.0.0.1:4291${storyboardCanvasPath(canvas)}`)
  const card = page.locator('.wb-details:not([hidden])')
  const open = async id => { await openCanvasCard(page, id); const advanced = card.getByRole('button', { name: '高级设置', exact: true }); if (await advanced.count()) await advanced.click(); for (const summary of await card.locator('summary').all()) { if (/对象与制作关系|作用对象/.test(await summary.innerText())) { if (!(await summary.evaluate(el => el.parentElement.open))) await summary.click() } } }
  const read = async () => (await (await fetch(storyboardCanvasApi(base, canvas.id))).json()).data
  const poll = async predicate => { for (let i = 0; i < 80; i++) { const state = await read(); if (predicate(state)) return state; await delay(150) } throw Error('saved document did not reach expected state') }
  await open('line')
  await card.getByRole('textbox', { name: '对白正文内容', exact: true }).fill('请等一等')
  await openDesignAssociation(card, /候选.*小雪/)
  await page.getByRole('button', { name: '用作说话对象', exact: true }).click()
  await poll(state => state.document.cards.find(item => item.id === 'line').input_bindings?.length === 1)
  await open('sound')
  await card.getByRole('textbox', { name: '环境声内容', exact: true }).fill('窗外雨声')
  await openDesignAssociation(card, /候选.*音频/)
  await page.getByRole('button', { name: '设为本地参考', exact: true }).click()
  await card.locator('audio').waitFor()
  await page.getByRole('spinbutton', { name: '参考起点秒', exact: true }).fill('0.1')
  await page.getByRole('spinbutton', { name: '参考终点秒', exact: true }).fill('0.9')
  await page.getByRole('button', { name: '应用区间', exact: true }).click()
  await poll(state => state.document.cards.find(item => item.id === 'sound').examples?.[0]?.end_ms === 900)
  await open('consumer')
  await poll(state => state.document.cards.find(item => item.id === 'consumer').input_bindings?.length === 1)
  await card.getByRole('button', { name: '预检运行', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await preview.waitFor()
  assert.match(await preview.textContent(), /图片不包含声音/)
  await preview.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).click()
  await card.getByRole('region', { name: '当前正式输出', exact: true }).getByRole('button', { name: '预览输出 3', exact: true }).waitFor()
  const calls = (await (await fetch(`${api}/test/image-controls`)).json()).calls
  assert.equal(calls.length, 1)
  assert.ok(!JSON.stringify(calls).includes(audio.id), 'audio example never becomes a model input')
  await open('act')
  await openDesignAssociation(card, /候选.*对白卡/)
  await page.getByRole('button', { name: '用作对白依据', exact: true }).click()
  await page.getByRole('button', { name: '解除对白依据', exact: true }).waitFor().catch(async error => {
    const details = await page.locator('.canvas-status-host').allTextContents()
    throw new Error(`对白依据没有采用：${details.join('；')}`, { cause: error })
  })
  await poll(state => state.document.cards.find(item => item.id === 'act').input_bindings?.some(binding => binding.input_port === 'dialogue_basis'))
  const outputs = (await (await fetch(storyboardCanvasApi(base, canvas.id, `/cards/act/outputs`))).json()).data.outputs
  assert.doesNotMatch(outputs[0].text, /请等一等/)
  assert.match(outputs[0].text, /line-1.*小雪/)
  assert.ok(!('content' in outputs[0].payload.dialogue_basis[0]))
  assert.equal(outputs[0].payload.dialogue_basis[0].speaker.object_id, 'alice')
  await page.reload()
  await open('act')
  await openDesignAssociation(card, /候选.*对白卡/)
  await page.getByRole('button', { name: '解除对白依据', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await open('line')
  assert.equal(await card.getByRole('textbox', { name: '对白正文内容', exact: true }).innerText(), '请等一等')
  await page.screenshot({ path: join(output, 'dialogue-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await card.evaluate(element => element.scrollWidth <= element.clientWidth), true)
  await page.screenshot({ path: join(output, 'dialogue-mobile.png'), fullPage: true })
  console.log('Dialogue sound browser passed; evidence:', output)
} finally { await cleanup() }
