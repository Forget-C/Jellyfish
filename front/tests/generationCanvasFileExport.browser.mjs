import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { createServer } from 'vite'
import { browserCleanup, browserOutput, captureBackend } from './browser-runtime.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-canvas-original-export-')
const database = join(output, 'browser.sqlite')
const media = join(output, 'media')
const api = 'http://127.0.0.1:8692'
const origin = 'http://127.0.0.1:4692'
const base = api + '/api/v1/studio/generation-canvases'
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_DATABASE: database, CANVAS_BROWSER_MEDIA_STORAGE: media, CANVAS_BROWSER_PORT: '8692' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)

async function publish(canvas, runId, items) {
  await mkdir(media, { recursive: true })
  await Promise.all(items.map(({ id, bytes }) => writeFile(join(media, id + '.png'), bytes)))
  const db = new DatabaseSync(database)
  try {
    db.exec('PRAGMA busy_timeout = 8000; BEGIN IMMEDIATE')
    const insertFile = db.prepare("INSERT INTO files(tenant_id,owner_user_id,id,type,name,storage_key,tags,content_type,created_at) VALUES ('default','admin',?,'image',?,?,'[]','image/png',?)")
    for (const { id, name, order } of items) insertFile.run(id, name, 'files/' + id + '.png', '2026-12-01 00:00:' + String(order).padStart(2, '0'))
    db.prepare("INSERT INTO generation_canvas_runs(id,canvas_id,lifecycle,revision) VALUES (?,?,'finished',0)").run(runId, canvas.id)
    const nodeId = runId + '-node'
    const results = items.map(({ id }, position) => ({
      modality: 'image', file_id: id, source: { canvas_id: canvas.id, card_id: 'producer', port_id: 'image', position },
    }))
    if (runId === 'first-run') results.push({ ...results[0], source: { ...results[0].source, position: items.length } })
    const basis = JSON.stringify({ card: { type: 'model.image' } })
    db.prepare("INSERT INTO generation_canvas_run_nodes(id,run_id,canvas_id,card_id,status,stage,text,basis,basis_hash,outputs,execution_snapshot,current_output_updated) VALUES (?,?,?,'producer','succeeded','succeeded','',?,?,?,?,0)")
      .run(nodeId, runId, canvas.id, basis, runId, JSON.stringify(results), JSON.stringify({ admitted_cursor: runId === 'first-run' ? 1 : 2 }))
    db.prepare("INSERT INTO generation_canvas_result_sets(id,canvas_id,node_id,card_id,basis_hash,basis,outputs) VALUES (?,?,?,'producer',?,?,?)")
      .run(runId + '-result', canvas.id, nodeId, runId, basis, JSON.stringify(results))
    db.exec('COMMIT')
  } finally { db.close() }
}

function setCurrentOutput(canvas, runId) {
  const db = new DatabaseSync(database)
  try {
    db.exec('PRAGMA busy_timeout = 8000')
    db.prepare(`INSERT INTO generation_canvas_current_outputs(canvas_id,card_id,result_set_id)
      VALUES (?,'producer',?) ON CONFLICT(canvas_id,card_id) DO UPDATE SET result_set_id=excluded.result_set_id`)
      .run(canvas.id, runId + '-result')
  } finally { db.close() }
}

let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (backend.exitCode !== null) throw Error('isolated export backend exited')
    try { if ((await fetch(base)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  const response = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '原件导出测试' }) })
  assert.ok(response.ok, await response.clone().text())
  const canvas = (await response.json()).data
  const saved = await fetch(base + '/' + canvas.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'save-producer', expected_revision: 0,
      document: { ...canvas.document, cards: [{ id: 'producer', type: 'model.image' }], display_titles: { 'card:producer': '出图卡' } } }) })
  assert.ok(saved.ok, await saved.clone().text())
  const first = Buffer.concat([Buffer.from('first-original'), Buffer.alloc(1024 * 1024 + 7, 0x3e)])
  const second = Buffer.from('second-original')
  await publish(canvas, 'first-run', [
    { id: 'first', name: '镜头', order: 50, bytes: first },
    { id: 'second', name: '镜头', order: 0, bytes: second },
    ...Array.from({ length: 24 }, (_, index) => ({ id: 'file-' + index, name: '未选文件 ' + index, order: index + 1, bytes: Buffer.from(String(index)) })),
  ])

  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4692,
    strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  // 先加载画布列表，隔离首次 Vite 模块转换与画布请求计时。
  await page.goto(origin + '/canvases')
  await page.getByRole('button', { name: /新建画布/ }).waitFor()
  page.setDefaultTimeout(8000)
  await page.goto(origin + '/canvases/' + canvas.id)
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '画布成果' })
  const select = () => panel.getByRole('checkbox', { name: '选择 镜头', exact: true })
  const exportButton = count => panel.getByRole('button', { name: '导出所选（' + count + '）', exact: true })
  const download = async count => {
    const next = page.waitForEvent('download')
    await exportButton(count).click()
    const file = await next
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
  }
  const firstPage = async () => {
    await panel.getByRole('button', { name: '上一页' }).click()
    await panel.getByText('1 / 2', { exact: true }).waitFor()
  }
  await select().check()
  await panel.getByRole('button', { name: '下一页' }).click()
  await panel.getByText('2 / 2', { exact: true }).waitFor()
  await select().check()
  await publish(canvas, 'regeneration', [{ id: 'new-version', name: '镜头新版', order: 55, bytes: Buffer.from('new-generation') }])

  const originalPath = join(media, 'second.png')
  await rename(originalPath, originalPath + '.missing')
  const downloads = []
  page.on('download', file => downloads.push(file))
  await exportButton(2).click()
  await panel.getByRole('alert').getByText('无法读取原件：镜头', { exact: true }).waitFor()
  assert.equal(downloads.length, 0, 'missing original must not deliver a partial ZIP')
  assert.ok(await select().isChecked())
  await rename(originalPath + '.missing', originalPath)

  const zipped = await download(2)
  assert.ok(zipped.name.endsWith('.zip'))
  const contents = unzipSync(zipped.bytes)
  assert.equal(Object.keys(contents).length, 2)
  assert.deepEqual(Buffer.from(contents['镜头.png']), first)
  assert.deepEqual(Buffer.from(contents['镜头 (2).png']), second)

  await select().uncheck()
  await firstPage()
  await panel.getByRole('button', { name: '预览 镜头新版' }).waitFor()
  assert.ok(await select().isChecked(), 'old version still selected after list refresh')
  assert.deepEqual(await download(1), { name: '镜头.png', bytes: first })
  await panel.getByRole('combobox', { name: '媒体类型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('图片', { exact: true }).click()
  await exportButton(0).waitFor()
  assert.ok(await exportButton(0).isDisabled())
  await select().check()
  await exportButton(1).waitFor()
  await panel.getByRole('combobox', { name: '使用状态' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('未在用', { exact: true }).click()
  await exportButton(0).waitFor()
  assert.ok(await exportButton(0).isDisabled(), 'changing the use filter clears file selection')

  setCurrentOutput(canvas, 'first-run')
  const chooseFilter = async (label, value) => {
    await panel.getByRole('combobox', { name: label }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(value, { exact: true }).click()
  }
  await chooseFilter('来源卡片', '出图卡')
  await chooseFilter('使用状态', '在用')
  await panel.getByText('共 26 项文件', { exact: true }).waitFor()
  assert.equal(await panel.getByRole('listitem').count(), 24)
  await panel.getByRole('button', { name: '全选筛选结果（26）', exact: true }).click()
  await exportButton(26).waitFor()
  await panel.getByRole('button', { name: '下一页' }).click()
  await panel.getByText('2 / 2', { exact: true }).waitFor()
  assert.ok(await select().isChecked(), 'all-selected includes a file on the unseen second page')
  await publish(canvas, 'new-publication', [{ id: 'after-select', name: '全选后生成', order: 58, bytes: Buffer.from('after-selection') }])
  setCurrentOutput(canvas, 'new-publication')
  await panel.getByRole('button', { name: '上一页' }).click()
  await panel.getByRole('button', { name: '预览 全选后生成' }).waitFor()
  await panel.getByRole('button', { name: '全选筛选结果（1）', exact: true }).waitFor()
  const frozen = unzipSync((await download(26)).bytes)
  assert.equal(Object.keys(frozen).length, 26)
  assert.deepEqual(Buffer.from(frozen['镜头.png']), first)
  assert.deepEqual(Buffer.from(frozen['镜头 (2).png']), second)
  for (let index = 0; index < 24; index++) {
    assert.deepEqual(Buffer.from(frozen['未选文件 ' + index + '.png']), Buffer.from(String(index)))
  }
  assert.equal(frozen['全选后生成.png'], undefined)
  await chooseFilter('使用状态', '未在用')
  await exportButton(0).waitFor()
  assert.ok(await exportButton(0).isDisabled(), 'changing the filter clears the frozen set')

  const selectionPath = '**/files/selection?*'
  let resumeSelection
  const pausedSelection = new Promise(resolve => { resumeSelection = resolve })
  await page.route(selectionPath, async route => {
    await pausedSelection
    await route.continue()
  }, { times: 1 })
  const selectionRequest = page.waitForRequest(selectionPath)
  await panel.getByRole('button', { name: '全选筛选结果（27）', exact: true }).click()
  await selectionRequest
  await chooseFilter('使用状态', '在用')
  const selectionResponse = page.waitForResponse(selectionPath)
  resumeSelection()
  assert.equal((await selectionResponse).status(), 200)
  await panel.getByRole('button', { name: '全选筛选结果（1）', exact: true }).waitFor()
  assert.ok(await exportButton(0).isDisabled(), 'late select-all cannot restore selection for a previous filter')
  console.log('Canvas original export: manual and filtered cross-page selection, version stability, failure retry and exact bytes passed')
} finally {
  await cleanup()
}
