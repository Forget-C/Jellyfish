import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeCanvasDetails, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-video-')
const fixture = join(output, 'left.mp4'), second = join(output, 'right.mp4')
for (const [path, x] of [[fixture, 30], [second, 110]]) {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=160x90:r=10:d=3',
    '-vf', `drawbox=x=${x}:y=40:w=16:h=16:color=blue:t=fill`, '-c:v', 'libx264', path])
}
const api = 'http://127.0.0.1:8293', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_video_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8293', CANVAS_VIDEO_FIXTURE: fixture, CANVAS_SECOND_FIXTURE: second }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, server: { host: '127.0.0.1', port: 4293, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const canvas = (await (await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '视频用途' }) })).json()).data
  const url = base + '/' + canvas.id
  const send = async (path, body, method = 'POST') => {
    const resp = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(resp.ok, await resp.clone().text())
    return (await resp.json()).data
  }
  const get = async path => (await (await fetch(path)).json()).data
  const controls = async () => (await (await fetch(api + '/test/video-controls')).json()).seams || []
  const document = { ...canvas.document, cards: [
    { id: 'shot', type: 'direction.shot', productions: ['b', 'a'].map(model_card_id => ({ model_card_id, role: 'segment' })) },
    ...['a', 'b'].map(id => ({ id, type: 'model.video', model_id: 'video-frames', config: { ratio: '16:9', seconds: 5 },
      prompt: { segments: [{ id: 'p', kind: 'text', text: '手持方块' }] },
      acceptance_requirements: [{ id: 'cube', content: '手持方块', scope: '首帧' }] })),
    { id: 'check', type: 'review.check' },
  ], edges: [{ id: 'observe', source_card: 'a', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }],
  input_order: { check: { check_basis: ['observe'] } } }
  await send(url, { request_id: 'seed', expected_revision: canvas.revision, document }, 'PUT')
  await send(api + '/test/video-controls', { release: true })
  const versions = []
  for (const id of ['a', 'b']) {
    const check = url + '/checks/' + id
    const pre = await send(url + '/precheck', { card_id: id })
    const run = await send(url + '/runs', { request_id: 'run' + id, preview_token: pre.preview_token })
    versions.push(run.run_id)
    for (let n = 0; n < 150 && !(await get(check + '/products')).length; n++) await delay(100)
    const [row] = await get(check + '/products')
    const product = check + '/products/' + run.run_id + '/' + row.node_id + '/0'
    const plan = await get(product + '?check_model_id=joint-vl')
    await send(product + '/runs', { expected_revision: plan.revision, expected_calls: 1, check_model_id: 'joint-vl', basis_hash: plan.basis.basis_hash })
    for (let n = 0; n < 80 && !(await get(check + '/reports'))[0].results.length; n++) await delay(100)
    assert.equal((await get(check + '/reports'))[0].results[0].outcome, 'conforming')
  }
  await page.goto('http://127.0.0.1:4293/canvases/' + canvas.id)
  await openCanvasCard(page, 'check')
  const card = page.getByRole('dialog', { name: /^(检查|验收)卡$/ })
  await card.getByRole('tab', { name: '联合验收' }).click()
  await card.getByRole('button', { name: '按制作片段预填' }).click()
  const list = card.getByRole('list', { name: '接缝顺序' }).getByRole('listitem')
  await list.last().getByRole('button', { name: '上移' }).click()
  await card.getByRole('tab', { name: '检查记录' }).click()
  await card.getByRole('tab', { name: '联合验收' }).click()
  await list.first().getByText(new RegExp(versions[0].slice(0, 8))).waitFor()
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'check')
  await card.getByRole('tabpanel', { name: '联合验收' }).waitFor()
  assert.equal(await list.count(), 0)
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'a')
  await page.getByRole('button', { name: '生成检查', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '生成检查', exact: true })
  await dialog.getByRole('tab', { name: '联合验收' }).click()
  await dialog.getByRole('combobox', { name: '本次验收模型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('qwen3-vl-plus', { exact: true }).click()
  await dialog.getByRole('button', { name: '按制作片段预填' }).click()
  const rows = dialog.getByRole('list', { name: '接缝顺序' }).getByRole('listitem')
  await rows.first().getByText(new RegExp(versions[1].slice(0, 8))).waitFor()
  await rows.last().getByRole('button', { name: '上移' }).click()
  await rows.first().getByText(new RegExp(versions[0].slice(0, 8))).waitFor()
  await dialog.getByRole('tab', { name: '检查记录' }).click()
  await dialog.getByRole('tab', { name: '联合验收' }).click()
  assert.equal(await rows.count(), 2, 'joint choices survive a visit to reports')
  await rows.first().getByText(new RegExp(versions[0].slice(0, 8))).waitFor()
  await dialog.locator('.ant-modal-close').click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '生成检查', exact: true }).click()
  assert.equal(await dialog.getByRole('tab', { name: '联合验收' }).getAttribute('aria-selected'), 'true')
  assert.equal(await rows.count(), 0, 'close clears unsubmitted joint choices')
  await dialog.getByRole('combobox', { name: '本次验收模型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('qwen3-vl-plus', { exact: true }).click()
  await dialog.getByRole('button', { name: '按制作片段预填' }).click()
  await rows.last().getByRole('button', { name: '上移' }).click()
  const preview = dialog.getByRole('button', { name: '核对联合验收' })
  await preview.click()
  await dialog.locator('footer').getByText(/qwen3-vl-plus.*预计调用 1 次/).waitFor()
  const selector = dialog.locator('footer').locator('.ant-select')
  await selector.hover()
  await selector.locator('.ant-select-clear').click()
  await preview.waitFor()
  assert.equal(await rows.count(), 2, 'changing the model invalidates only the plan')
  await rows.first().getByText(new RegExp(versions[0].slice(0, 8))).waitFor()
  const refreshed = page.waitForResponse(response => response.url().includes('/checks/a/joint?'))
  await dialog.getByRole('combobox', { name: '本次验收模型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('qwen3-vl-plus', { exact: true }).click()
  await refreshed
  // 候选读取后撤下第二份存储对象，历史记录仍在。预览应只标记该项。
  await dialog.getByRole('button', { name: '按制作片段预填' }).waitFor()
  const media = join(output, 'media')
  const right = readFileSync(second)
  const stored = readdirSync(media).find(name => readFileSync(join(media, name)).equals(right))
  assert.ok(stored)
  const path = join(media, stored)
  renameSync(path, path + '.missing')
  await preview.click()
  await rows.last().getByText('所选产物已失效，请重新选择').waitFor()
  assert.equal(await rows.count(), 2)
  assert.equal(await preview.isDisabled(), true)
  assert.equal(await rows.first().getByRole('alert').count(), 0)
  await rows.first().getByText(new RegExp(versions[0].slice(0, 8))).waitFor()
  renameSync(path + '.missing', path)
  await dialog.getByRole('tab', { name: '检查记录' }).click()
  await dialog.getByRole('tab', { name: '联合验收' }).click()
  await preview.click()
  await dialog.getByRole('button', { name: '取消确认' }).click()
  assert.deepEqual(await controls(), [])
  await preview.click()
  await dialog.getByRole('button', { name: '确认联合验收' }).click()
  await dialog.getByText('接缝处换手', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '请助手修改 · a' }).waitFor()
  await dialog.getByRole('button', { name: '请助手修改 · b' }).waitFor()
  assert.deepEqual(await controls(), [['video_url', 'video_url']])
  const reports = (await get(url + '/checks/a/reports')).filter(item => item.joint_products)
  assert.equal(reports.length, 1)
  assert.deepEqual(reports[0].joint_products.map(item => item.run_id), versions)
  assert.deepEqual(reports[0].results[0].observed_media.map(item => item.description), ['左手持物', '右手持物'])
  await dialog.getByRole('button', { name: '补充说明后重新检查' }).click()
  await dialog.getByRole('textbox', { name: '本次复核说明' }).fill('核对持物手')
  await dialog.getByRole('button', { name: '按原报告复核' }).click()
  await dialog.getByRole('button', { name: '查看最新报告' }).click()
  await dialog.getByText(/原报告复核 ·/).click()
  await dialog.getByText(/本次复核说明.*核对持物手/).waitFor()
  await dialog.getByText('接缝处换手', { exact: true }).waitFor()
  assert.deepEqual(await controls(), [['video_url', 'video_url'], ['video_url', 'video_url']])
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
