import { toggleRunHistory } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import { createStoryboardCanvas, storyboardCanvasPath } from './storyboard-canvas-fixture.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-files-')
const api = 'http://127.0.0.1:8688'
const base = `${api}/api/v1/studio/generation-canvases`
const database = join(output, 'browser.sqlite')
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_DATABASE: database, CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8688' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
const json = { 'Content-Type': 'application/json' }
const freePath = canvas => `/canvases/${canvas.id}`
const storyPath = storyboardCanvasPath
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7WQAAAAASUVORK5CYII=', 'base64')

async function seedFiles(canvas, anotherCanvas) {
  const media = join(output, 'media')
  await mkdir(media, { recursive: true })
  const video = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=32x24:r=10:d=1',
    '-codec:v', 'libx264', '-pix_fmt', 'yuv420p', join(media, 'latest.mp4')])
  assert.equal(video.status, 0, String(video.stderr))
  const audio = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=1', join(media, 'extracted.wav')])
  assert.equal(audio.status, 0, String(audio.stderr))
  const frames = Array.from({ length: 24 }, (_, index) => ['archive-' + index, '旧版图片 ' + index])
  const imageFiles = [
    ['duplicate', '同轮图片'], ['partial', '失败前图片'], ['cancelled', '取消前图片'],
    ['picked', '选帧图片'], ['legacy-orphan', '旧选帧图片'], ['other', '另一画布图片'], ['uploaded', '上传的参考'],
    ['deleted', '已删除文件'], ...frames,
  ]
  await Promise.all(imageFiles.map(([id]) => writeFile(join(media, id + '.png'), image)))
  const db = new DatabaseSync(database)
  try {
    db.exec('PRAGMA busy_timeout = 8000; BEGIN IMMEDIATE')
    const insertFile = db.prepare("INSERT INTO files(tenant_id,owner_user_id,id, type, name, storage_key, tags, content_type, created_at) VALUES ('default','admin',?, ?, ?, ?, ?, ?, ?)")
    const add = (id, type, name, suffix, contentType, day) =>
      insertFile.run(id, type, name, 'files/' + id + '.' + suffix, '[]', contentType, '2026-12-' + day + ' 00:00:00')
    imageFiles.forEach(([id, name]) => add(id, 'image', name, 'png', 'image/png', id.startsWith('archive') ? '01' : '03'))
    add('latest', 'video', '最新镜头视频', 'mp4', 'video/mp4', '04')
    add('extracted', 'audio', '已提取音轨', 'wav', 'audio/wav', '03')
    db.prepare("UPDATE files SET deleted_at='2026-12-04 00:01:00' WHERE id='deleted'").run()
    const addRun = db.prepare("INSERT INTO generation_canvas_runs(id, canvas_id, lifecycle, revision) VALUES(?, ?, 'finished', 0)")
    const addNode = db.prepare('INSERT INTO generation_canvas_run_nodes(id, run_id, canvas_id, card_id, status, stage, text, basis, basis_hash, outputs, execution_snapshot, current_output_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)')
    const addSet = db.prepare('INSERT INTO generation_canvas_result_sets(id, canvas_id, node_id, card_id, basis_hash, basis, outputs) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const basis = JSON.stringify({ card: { type: 'model.video' } })
    let admittedCursor = 0
    const record = (canvasId, runId, cardId, status, mediaRows) => {
      addRun.run(runId, canvasId)
      const outputs = JSON.stringify(mediaRows.map(([id, type], position) => ({
        source: { canvas_id: canvasId, card_id: cardId, port_id: type, position }, modality: type,
        ...(type === 'text' ? { text: id } : { file_id: id }),
      })))
      const nodeId = runId + '-node'
      addNode.run(nodeId, runId, canvasId, cardId, status, status, '', basis, runId, outputs, JSON.stringify({ admitted_cursor: ++admittedCursor }))
      if (status === 'succeeded') addSet.run(runId + '-results', canvasId, nodeId, cardId, runId, basis, outputs)
    }
    record(canvas.id, 'historical', 'older-card', 'succeeded', frames.map(([id]) => [id, 'image']))
    record(canvas.id, 'repeated', 'source-card', 'succeeded', [['duplicate', 'image'], ['latest', 'video'], ['纯文本成果', 'text']])
    record(canvas.id, 'failed', 'source-card', 'failed', [['duplicate', 'image'], ['partial', 'image'], ['deleted', 'image']])
    record(canvas.id, 'cancelled', 'source-card', 'cancelled', [['cancelled', 'image']])
    record(anotherCanvas.id, 'different-canvas', 'other-source', 'succeeded', [['other', 'image']])
    const usage = db.prepare("INSERT INTO file_usages(file_id, project_id, usage_kind, source_ref) VALUES (?, ?, 'generation_upload', ?)")
    usage.run('uploaded', null, canvas.id + ':content:external')
    usage.run('picked', null, canvas.id + ':media:older-card')
    usage.run('legacy-orphan', null, canvas.id + ':processor:legacy-orphan')
    usage.run('extracted', null, canvas.id + ':processor:extracted')
    db.prepare("INSERT INTO tasks(tenant_id,initiator_user_id,id, created_at, kind, title, status, stage, input_snapshot, result, execution_mode) VALUES ('default','admin','extracted', '2026-12-03 00:00:00', 'canvas_media_processing', '视频音轨', 'succeeded', 'succeeded', ?, ?, 'direct')")
      .run(JSON.stringify({ canvas_id: canvas.id, card_id: 'source-card' }), JSON.stringify({ file_id: 'extracted' }))
    db.exec('COMMIT')
  } finally { db.close() }
}
function seedFileUsage(canvasId) {
  const db = new DatabaseSync(database)
  try {
    db.exec('PRAGMA busy_timeout = 8000; BEGIN IMMEDIATE')
    db.prepare("INSERT INTO providers(tenant_id,id, provider_key, name, base_url, api_key, api_secret, description, status, created_by) VALUES ('default','usage-omni', 'kling', '测试主体能力', 'https://provider.test', 'fixture', '', '', 'testing', '')").run()
    const profile = { video_modes: { subject_reference: { supported: true, reference_kinds: ['image'] } } }
    db.prepare("INSERT INTO models(id, name, category, provider_id, params, capability_profile, description, created_by) VALUES ('usage-video', 'kling-3.0', 'video', 'usage-omni', '{}', ?, '', '')").run(JSON.stringify(profile))
    const addSet = db.prepare('INSERT INTO generation_canvas_result_sets(id, canvas_id, node_id, card_id, basis_hash, basis, outputs) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const currentMedia = ['archive-22', 'archive-23'].map((fileId, position) => ({
      source: { canvas_id: canvasId, card_id: 'older-card', port_id: 'image', position },
      modality: 'image', file_id: fileId,
    }))
    addSet.run('usage-current', canvasId, 'historical-node', 'older-card', 'current', '{}', JSON.stringify(currentMedia))
    const historicalInput = { source: { canvas_id: canvasId, card_id: 'older-card', port_id: 'image', position: 0 },
      modality: 'image', file_id: 'archive-0' }
    db.prepare("UPDATE generation_canvas_run_nodes SET basis = ? WHERE id = 'historical-node'")
      .run(JSON.stringify({ card: { type: 'model.image' }, input: { media: [historicalInput] } }))
    db.prepare('INSERT INTO generation_canvas_current_outputs(canvas_id, card_id, result_set_id) VALUES (?, ?, ?)')
      .run(canvasId, 'older-card', 'usage-current')
    db.exec('COMMIT')
  } finally { db.close() }
}

async function savedUsageDocument(canvas) {
  const url = `${base}/${canvas.id}`
  const { data: current } = await (await fetch(url)).json()
  const identity = cardId => ({ canvas_id: canvas.id, card_id: cardId, port_id: 'image', position: 0 })
  const roles = [
    ['role', 'reference.character', '孙悟空', 'duplicate'],
    ['place', 'reference.place', '荒芜山谷', 'partial'],
    ['candidate', 'reference.character', '未提及人物', 'cancelled'],
  ]
  const blocks = roles.flatMap(([id, type, name, fileId]) => [
    { id: id + '-image', type: 'content.image', file_id: fileId },
    { id, type, name, image_binding: { source: identity(id + '-image'), file_id: fileId } },
  ])
  const edges = roles.flatMap(([id]) => [
    { id: 'bind-' + id, source_card: id + '-image', source_port: 'image', target_card: id, target_port: 'image_source' },
    { id: 'wire-' + id, source_card: id, source_port: 'image', target_card: 'usage-consumer', target_port: 'subject_image' },
  ])
  const input = {
    id: 'usage-consumer', type: 'model.video', model_id: 'usage-video',
    input_bindings: [{ id: 'manual-place', input_port: 'subject_image', source: identity('place'), prompt_owned: true }],
    prompt: { segments: [{ id: 'text', kind: 'text', text: '孙悟空挥棒' },
      { id: 'place-ref', kind: 'reference', binding_id: 'manual-place' }] },
  }
  const doc = { ...current.document,
    cards: [...current.document.cards, ...blocks, input,
      { id: 'older-card', type: 'model.image' },
      { id: 'old-copy', type: 'content.image', file_id: 'archive-1' }],
    display_titles: { ...current.document.display_titles, 'card:usage-consumer': '引用镜头',
      'card:older-card': '出图卡', 'card:old-copy': '旧版另存' },
    edges, input_order: { ...Object.fromEntries(roles.map(([id]) => [id, { image_source: ['bind-' + id] }])),
      'usage-consumer': { subject_image: roles.map(([id]) => 'wire-' + id) } },
  }
  const save = async (requestId, revision, document) => {
    const response = await fetch(url, { method: 'PUT', headers: json,
      body: JSON.stringify({ request_id: requestId, expected_revision: revision, document }) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const saved = await save('file-usage-test', current.revision, doc)
  return () => save('file-usage-exclude', saved.revision, { ...doc,
    cards: [...doc.cards.filter(card => card.id !== input.id), { ...input, excluded_subject_card_ids: ['role'] }],
  })
}

let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw Error('isolated canvas files backend exited')
    try { if ((await fetch(base)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready, 'isolated canvas files backend ready')
  const createFree = async name => {
    const response = await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name }) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const free = await createFree('画布文件测试')
  const other = await createFree('对照画布')
  const scene = await createStoryboardCanvas(base, '场次画布文件测试')
  const response = await fetch(`${base}/${free.id}`, { method: 'PUT', headers: json,
    body: JSON.stringify({ request_id: 'source-card', expected_revision: 0,
      document: { ...free.document, cards: [{ id: 'source-card', type: 'content.text', text: '现存来源卡' }],
        display_titles: { 'card:source-card': '镜头一' } } }) })
  assert.ok(response.ok, await response.clone().text())
  await seedFiles(free, other)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4688,
    strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  // 先加载画布列表，隔离首次 Vite 模块转换与画布请求计时。
  await page.goto('http://127.0.0.1:4688/canvases')
  await page.getByRole('button', { name: /新建画布/ }).waitFor()
  page.setDefaultTimeout(8000)
  const openPanel = async () => {
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    return page.getByRole('complementary', { name: '画布成果' })
  }
  const firstRuntime = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/runtime'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`http://127.0.0.1:4688${freePath(free)}`)
  assert.ok((await firstRuntime).ok(), 'seeded runtime fixture is readable')
  const world = page.locator('.generation-world')
  await world.waitFor()
  await toggleRunHistory(page)
  const history = page.getByRole('complementary', { name: '运行历史' })
  await history.waitFor()
  const drawerBounds = await history.boundingBox()
  await history.getByRole('button', { name: '关闭详情' }).click()
  await history.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '适应全部', exact: true }).click()
  const transform = await world.evaluate(element => element.style.transform)
  const videoRequests = []
  page.on('request', request => { if (request.url().endsWith('/latest/download')) videoRequests.push(request.url()) })
  const panel = await openPanel()
  await panel.getByText('共 31 项文件', { exact: true }).waitFor()
  const fileBounds = await panel.boundingBox()
  assert.ok(Math.abs(fileBounds.x - drawerBounds.x) < 2)
  assert.deepEqual({ y: fileBounds.y, width: fileBounds.width, height: fileBounds.height },
    { y: drawerBounds.y, width: drawerBounds.width, height: drawerBounds.height })
  await panel.getByRole('combobox', { name: '使用状态' }).waitFor()
  const items = panel.getByRole('listitem')
  assert.equal(await items.count(), 24)
  await page.screenshot({ path: join(output, 'canvas-files-desktop.png') })
  await items.first().getByText('最新镜头视频', { exact: true }).waitFor()
  assert.equal(await panel.getByRole('button', { name: '预览 同轮图片' }).count(), 1)
  for (const name of ['失败前图片', '取消前图片', '选帧图片', '已提取音轨']) {
    await panel.getByRole('button', { name: '预览 ' + name }).waitFor()
  }
  await panel.getByRole('button', { name: '预览 选帧图片', exact: true }).getByText(/来源卡已删除/).waitFor()
  await panel.getByRole('button', { name: '预览 旧选帧图片', exact: true }).getByText('来源卡未知').waitFor()
  assert.equal(videoRequests.length, 0)
  const lastPreview = items.last().getByRole('button', { name: /^预览 / })
  await lastPreview.scrollIntoViewIfNeeded()
  const scrollPosition = () => panel.locator('.generation-files-list').evaluate(element => element.scrollTop)
  const previousScroll = await scrollPosition()
  assert.ok(previousScroll > 0)
  await lastPreview.click()
  await panel.getByRole('button', { name: '返回画布文件' }).click()
  assert.equal(await scrollPosition(), previousScroll)
  await panel.getByRole('button', { name: '下一页', exact: true }).click()
  await panel.getByText('2 / 2', { exact: true }).waitFor()
  assert.equal(await items.count(), 7)
  assert.equal(await panel.getByText(/另一画布图片|上传的参考|已删除文件|纯文本成果/).count(), 0)

  const choose = async (label, value) => {
    await panel.getByRole('combobox', { name: label }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(value, { exact: true }).click()
  }
  const back = () => panel.getByRole('button', { name: '返回画布文件' }).click()
  await choose('来源卡片', '镜头一')
  await choose('媒体类型', '视频')
  await panel.getByText('共 1 项文件', { exact: true }).waitFor()
  const videoRow = panel.getByRole('button', { name: '预览 最新镜头视频' })
  await videoRow.click()
  const preview = panel.getByRole('region', { name: '媒体预览' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '媒体预览')
  await preview.getByText('读取依据 · 租户管理员', { exact: true }).waitFor({ timeout: 4000 })
  await preview.getByText('当前可见范围', { exact: true }).waitFor()
  await preview.locator('video[controls]').waitFor()
  await page.waitForFunction(() => document.querySelector('.generation-files-preview video')?.readyState >= 1)
  assert.ok(videoRequests.length > 0)
  await back()
  await videoRow.waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '预览 最新镜头视频')
  await choose('媒体类型', '音频')
  await panel.getByRole('button', { name: '预览 已提取音轨' }).click()
  await preview.locator('audio[controls]').waitFor()
  await page.waitForFunction(() => document.querySelector('.generation-files-preview audio')?.readyState >= 1)
  await back()
  await choose('媒体类型', '图片')
  await panel.getByRole('button', { name: '预览 同轮图片' }).click()
  await preview.getByRole('img', { name: '同轮图片' }).waitFor()
  assert.equal(await world.evaluate(element => element.style.transform), transform)
  await back()
  await choose('来源卡片', 'older-card · 来源卡已删除')
  await choose('媒体类型', '视频')
  await panel.getByText('没有符合筛选条件的文件', { exact: true }).waitFor()
  // 画布会记住筛选，进入窄屏全量核对前恢复全量范围。
  await choose('来源卡片', '全部来源')
  await choose('媒体类型', '全部类型')
  await panel.getByText('共 31 项文件', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '展开详情' }).click()
  await panel.getByRole('button', { name: '收起详情' }).waitFor()
  await panel.getByRole('button', { name: '关闭详情' }).click()
  await panel.waitFor({ state: 'hidden' })

  await page.goto(`http://127.0.0.1:4688${storyPath(scene)}`)
  await page.route('**/generation-canvases/*/files?*', route => route.fulfill({ status: 503 }), { times: 1 })
  const scenePanel = await openPanel()
  await scenePanel.getByRole('alert').getByText('读取画布文件失败', { exact: true }).waitFor()
  await scenePanel.getByRole('button', { name: '重试', exact: true }).click()
  await scenePanel.getByText('暂无画布文件', { exact: true }).waitFor()
  await scenePanel.getByRole('button', { name: '关闭详情' }).click()
  await scenePanel.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`http://127.0.0.1:4688${freePath(free)}`)
  await openPanel()
  const narrow = page.getByRole('dialog', { name: '画布成果' })
  await narrow.getByText('共 31 项文件', { exact: true }).waitFor()
  const narrowBounds = await narrow.boundingBox()
  assert.ok(narrowBounds.width <= 390 && narrowBounds.x >= 0)
  assert.ok(narrowBounds.y >= await page.locator('.canvas-workbench-toolbar').evaluate(element => element.getBoundingClientRect().bottom))
  await page.screenshot({ path: join(output, 'canvas-files-narrow.png') })
  await narrow.getByRole('button', { name: '关闭详情' }).click()
  await narrow.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 960 })
  seedFileUsage(free.id)
  const exclude = await savedUsageDocument(free)
  await page.goto(`http://127.0.0.1:4688${freePath(free)}`)
  const usagePanel = await openPanel()
  const row = name => usagePanel.getByRole('listitem').filter({ has: page.getByRole('button', { name: '预览 ' + name, exact: true }) })
  const showUsage = async name => {
    const item = row(name)
    await item.locator('summary').click()
    return item
  }
  await choose('使用状态', '在用')
  await usagePanel.getByText('共 6 项文件', { exact: true }).waitFor()
  await (await showUsage('同轮图片')).getByRole('button', { name: '定位使用卡片 引用镜头' }).getByText(/主体参考/).waitFor()
  await (await showUsage('失败前图片')).getByRole('button', { name: '定位使用卡片 引用镜头' }).getByText(/主体参考/).waitFor()
  const candidate = await showUsage('取消前图片')
  await candidate.getByRole('button', { name: '定位使用卡片 未提及人物' }).getByText(/参考主图/).waitFor()
  assert.equal(await candidate.getByRole('button', { name: '定位使用卡片 引用镜头' }).count(), 0)
  await (await showUsage('旧版图片 1')).getByRole('button', { name: '定位使用卡片 旧版另存' }).getByText(/卡片持有/).waitFor()
  await (await showUsage('旧版图片 22')).getByRole('button', { name: '定位使用卡片 出图卡' }).getByText(/当前输出/).waitFor()
  await (await showUsage('旧版图片 23')).getByRole('button', { name: '定位使用卡片 出图卡' }).getByText(/当前输出/).waitFor()
  const beforeLocate = await world.evaluate(element => element.style.transform)
  await row('同轮图片').getByRole('button', { name: '定位使用卡片 引用镜头' }).click()
  await usagePanel.waitFor({ state: 'hidden' })
  await page.waitForFunction(previous => document.querySelector('.generation-world')?.style.transform !== previous, beforeLocate)

  await exclude()
  await page.reload()
  await openPanel()
  await choose('来源卡片', '出图卡')
  await choose('媒体类型', '图片')
  await choose('使用状态', '未在用')
  await usagePanel.getByText('共 22 项文件', { exact: true }).waitFor()
  await row('旧版图片 0').getByText('本画布未在用', { exact: true }).waitFor()
  assert.equal(await row('旧版图片 1').count(), 0)
  await choose('来源卡片', '镜头一')
  await choose('使用状态', '在用')
  const excluded = await showUsage('同轮图片')
  await excluded.getByRole('button', { name: '定位使用卡片 孙悟空' }).getByText(/参考主图/).waitFor()
  assert.equal(await excluded.getByRole('button', { name: '定位使用卡片 引用镜头' }).count(), 0)
  console.log('Canvas files: both workspaces, historical media, scoped filters, pagination, previews and live card usage passed')
} finally {
  await cleanup()
}
