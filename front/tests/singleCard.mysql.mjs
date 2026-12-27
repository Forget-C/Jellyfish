import { openCanvasCard, closeCanvasDetails, openModelInspection } from './generationCanvasWorkbench.browser-helpers.mjs'
import { browserStartupAttempts, browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-single-')
const projectId = `single-${Date.now()}`, modelId = `${projectId}-text`
const api = 'http://127.0.0.1:18336', base = `${api}/api/v1/studio/generation-canvases`
const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
assert.equal(db.protocol, 'mysql+aiomysql:')
assert.equal(db.hostname, '127.0.0.1')
const references = process.env.CANVAS_REFERENCE_ORDER === '1'
assert.match(db.pathname, references ? /^\/jellyfish_check_s10a24/ : /^\/jellyfish_check_s10a36/)
const useFrame = references || process.env.CANVAS_SINGLE_FRAME === '1'
const video = await readFile(process.env.CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE)

const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_SINGLE_FRAME: useFrame ? '1' : '0', CANVAS_BROWSER_PORT: '18336', CANVAS_BROWSER_PROJECT_ID: projectId, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < browserStartupAttempts(process.env); attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try {
      if ((await fetch(base)).ok) { ready = true; break }
    } catch (error) {
      // The isolated backend may still be starting and not yet listening on its port.
      if (error?.cause?.code !== 'ECONNREFUSED') throw error
    }
    await delay(250)
  }
  assert.ok(ready, 'isolated backend ready')
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 19336, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const control = async body => (await fetch(`${api}/test/runtime-controls`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
  await control({ release: 2 })
  const canvas = (await (await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '单卡预检与实收' }) })).json()).data
  const url = `${base}/${canvas.id}`
  const request = async (path, body, method = 'POST') => {
    const response = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const cards = ['text', 'image', 'video'].map(id => ({
    id, type: 'model.' + id, model_id: id === 'text' ? modelId : 'story-' + id + '-model',
    prompt: { segments: [{ id: 'p', kind: 'text', text: '河面落日' + id }] },
    config: id === 'image' ? { count: useFrame ? 2 : 1 } : id === 'video' ? { seconds: 5, resolution: '720p', ratio: '16:9' } : {},
  }))
  const document = { ...canvas.document, cards }
  if (useFrame) {
    cards[2].input_bindings = [{ id: 'frame', input_port: 'first_frame',
      source: { canvas_id: canvas.id, card_id: 'image', port_id: 'image', position: 1 } }]
    cards[2].prompt.segments.push({ kind: 'instruction', id: 'start', command: '首帧参考',
      references: [{ id: 'second', kind: 'reference', binding_id: 'frame' }] })
    document.edges = [{ id: 'edge', source_card: 'image', source_port: 'image', target_card: 'video', target_port: 'first_frame' }]
    document.input_order = { video: { first_frame: ['edge'] } }
  }
  await request('', { request_id: 'seed', expected_revision: 0, document }, 'PUT')
  const waitRun = async id => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const controls = await (await fetch(`${api}/test/runtime-controls`)).json()
      assert.ok(!controls.worker_error, controls.worker_error)
      const state = await request('/runtime', undefined, 'GET')
      const run = state.runs.find(run => run.id === id)
      if (run?.lifecycle === 'finished') return run
      await delay(100)
    }
    assert.fail('real Worker finishes run')
  }

  await page.goto(`http://127.0.0.1:19336/canvases/${canvas.id}`)
  let secondFrame, firstBytes
  const results = {}
  const attempts = []
  page.on('request', request => {
    if (/\/(runs|precheck)$/.test(new URL(request.url()).pathname) && request.method() === 'POST') attempts.push(request.url())
  })
  let videoRevision = 2
  for (const card of cards) {
    if (references && card.id === 'video') {
      const saved = await request('', undefined, 'GET')
      const doc = saved.document
      for (const [id, bytes] of [['left', firstBytes], ['right', secondFrame.bytes]]) {
        const form = new FormData()
        form.append('file', new Blob([bytes], { type: 'image/png' }), 'same.png')
        form.append('usage_kind', 'generation_upload')
        const upload = await fetch(api + '/api/v1/studio/files/upload', { method: 'POST', body: form })
        assert.ok(upload.ok, await upload.clone().text())
        doc.cards.push({ id, type: 'content.image', file_id: (await upload.json()).data.id })
        doc.edges.push({ id, source_card: id, source_port: 'image', target_card: 'video', target_port: 'first_frame' })
      }
      const order = doc.input_order.video
      for (const [index, edges] of [['left', 'edge', 'right'], ['right', 'left', 'edge']].entries()) {
        order.first_frame = edges
        await request('', { request_id: 'sort-' + index, expected_revision: saved.revision + index, document: doc }, 'PUT')
        const pre = await request('/precheck', { card_id: 'video' })
        assert.ok(pre.can_run, JSON.stringify(pre.diagnostics))
        assert.equal(pre.input.media.length, 1)
        assert.equal(pre.input.media[0].token, '@图片' + (3 + index))
        assert.equal(pre.input.media[0].file_id, secondFrame.id)
        assert.deepEqual(pre.input.media[0].source, card.input_bindings[0].source)
      }
      const conflict = await request('', undefined, 'GET')
      const draft = conflict.document
      draft.cards.push({ id: 'shot', type: 'direction.shot', name: '下一镜' })
      draft.cards.find(item => item.id === 'video').input_bindings.push({
        id: 'subject', input_port: 'subject_image', subject_name: '船',
        source: { canvas_id: canvas.id, card_id: 'left', port_id: 'image', position: 0 },
      })
      await request('', { request_id: 'conflict', expected_revision: conflict.revision, document: draft }, 'PUT')
      await page.reload()
      const source = page.locator('article[data-card-id="image"]')
      await source.locator('.generation-title-button').press('Enter')
      const name = source.getByRole('textbox', { name: '卡片名称' })
      await name.fill('另一个同名来源')
      await name.press('Enter')
      await openCanvasCard(page, 'shot')
      await page.getByRole('button', { name: '添加制作位置' }).click()
      await page.getByRole('menuitem', { name: '视频片段', exact: true }).click()
      const handoff = '等待上镜末帧，来源未定'
      await page.getByRole('textbox', { name: '交接', exact: true }).fill(handoff)
      await closeCanvasDetails(page)
      await page.getByRole('button', { name: '保存画布' }).click()
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      const updated = await request('', undefined, 'GET')
      assert.equal(updated.document.display_titles['card:image'], '另一个同名来源')
      const shot = updated.document.cards.find(item => item.id === 'shot')
      assert.equal(shot.production_positions[0].handoff, handoff)
      assert.equal(shot.productions?.length || 0, 0)
      assert.ok(!updated.document.edges.some(edge => [edge.source_card, edge.target_card].includes('shot')))
      await openCanvasCard(page, 'video')
      const pending = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/precheck'))
      await page.getByRole('button', { name: '预检运行', exact: true }).click()
      const review = (await (await pending).json()).data
      assert.ok(review.diagnostics.some(d => d.code === 'VIDEO_REFERENCE_COMBINATION_OMITTED'), JSON.stringify(review.diagnostics))
      const dialog = page.getByRole('dialog', { name: '运行预检' })
      await dialog.getByRole('alert').filter({ hasText: '首帧本次跳过' }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: '仍然生成视频', exact: true }).count(), 1)
      await dialog.getByRole('button', { name: '返回画布' }).click()
      assert.equal((await control({})).media_calls.length, 1)
      await dialog.waitFor({ state: 'hidden' })
      await openModelInspection(page)
      await page.getByRole('button', { name: '取消主体图片 @图片2', exact: true }).click()
      await closeCanvasDetails(page)
      await page.getByRole('button', { name: '保存画布' }).click()
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      const chosen = await request('', undefined, 'GET')
      const target = chosen.document.cards.find(item => item.id === 'video')
      assert.deepEqual(target.input_bindings.map(item => item.id), ['frame'])
      assert.deepEqual(target.input_bindings[0].source, card.input_bindings[0].source)
      videoRevision = chosen.revision
      await page.reload()
    }
    await openCanvasCard(page, card.id)
    const details = page.locator('.wb-details:visible')
    const check = details.getByRole('button', { name: '预检运行', exact: true })
    if (card.id === 'text') {
      const path = `**/generation-canvases/${canvas.id}?project_id=`
      const saves = []
      await page.route(path, async route => {
        if (route.request().method() !== 'PUT') return route.continue()
        saves.push(route.request().postDataJSON().request_id)
        if (saves.length > 1) return route.continue()
        assert.ok((await route.fetch()).ok())
        await route.abort('failed')
      })
      card.prompt.segments[0].text = '落日倒影'
      await details.getByRole('textbox', { name: '模型正文', exact: true }).fill('落日倒影')
      await check.click()
      await page.getByText('请求结果未知，请重试核实原请求', { exact: true }).waitFor()
      assert.equal((await control({})).calls.length, 0)
      assert.deepEqual(attempts, [])
      await page.getByRole('button', { name: '保存画布' }).click()
      await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
      assert.ok(saves[0])
      assert.deepEqual(saves, [saves[0], saves[0]])
      await page.unroute(path)
    }
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/precheck'))
    await check.click()
    const preview = (await (await response).json()).data
    assert.equal(preview.model.id, card.model_id)
    assert.equal(preview.input.text, card.prompt.segments[0].text)
    assert.deepEqual(preview.execution_nodes, [card.id])
    assert.equal(preview.revision, card.id === 'video' ? videoRevision : 2)
    assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
    const accepted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/runs'))
    await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).click()
    const run = await waitRun((await (await accepted).json()).data.run_id)
    assert.equal(run.nodes.length, 1)
    const [node] = run.nodes
    assert.equal(node.card_id, card.id)
    assert.equal(node.status, 'succeeded', node.error_message)
    assert.deepEqual(node.basis.model, preview.model)
    assert.ok(node.result_set_id && node.current_output_updated)
    results[card.id] = node.result_set_id
    const { calls, media_calls } = await control({})
    assert.equal(calls.length, 1)
    const { name, params } = preview.model
    if (card.id === 'text') {
      assert.equal(calls[0].model, name)
      assert.equal(calls[0].temperature, params.temperature)
      assert.equal(calls[0].text, preview.input.text)
      assert.equal(media_calls.length, 0)
    } else {
      assert.ok(node.outputs[0].available && node.outputs[0].file_id)
      const file = await readFile(join(output, 'media', 'generated', node.task_id, '0'))
      const image = card.id === 'image'
      assert.equal(media_calls.length, image ? 1 : 2)
      if (image && useFrame) {
        assert.equal(params.count, 2)
        assert.equal(node.outputs.length, 2)
        const second = await readFile(join(output, 'media', 'generated', node.task_id, '1'))
        assert.notDeepEqual(second, file)
        firstBytes = file
        secondFrame = { key: `generated/${node.task_id}/1`, id: node.outputs[1].file_id, bytes: second }
        assert.ok(secondFrame.id && secondFrame.id !== node.outputs[0].file_id)
      }
      if (!image && useFrame) {
        assert.equal(preview.input.video_media.frames.first.file_id, secondFrame.id)
        assert.equal(media_calls.at(-1).path, '/ent/v2/img2video')
      }
      assert.deepEqual(media_calls.at(-1).body, {
        model: name, prompt: preview.input.text,
        ...(image ? { n: params.count, response_format: 'url' }
          : { aspect_ratio: params.ratio, duration: params.seconds, resolution: params.resolution }),
        ...(!image && useFrame ? { images: ['data:image/png;base64,' + secondFrame.bytes.toString('base64')] } : {}),
      })
      if (image) assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      else assert.deepEqual(file, video)
    }
    await closeCanvasDetails(page)
  }
  assert.equal(attempts.length, references ? 7 : 6)
  const reopened = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/runtime'))
  await page.reload()
  const snapshot = (await (await reopened).json()).data
  for (const card of cards) assert.equal(snapshot.current_outputs[card.id][0].result_set_id, results[card.id])
  if (useFrame) assert.equal(snapshot.current_outputs.image[1].file_id, secondFrame.id)
  if (references) {
    await control({ unavailable_media_key: secondFrame.key })
    const lost = await request('/precheck', { card_id: 'video' })
    assert.equal(lost.can_run, false, JSON.stringify(lost.diagnostics))
    assert.ok(lost.diagnostics.some(issue => issue.code === 'OUTPUT_MISSING' && issue.blocks.includes('run') && issue.target.segment_id === 'second'), JSON.stringify(lost.diagnostics))
    await control({ unavailable_media_key: null })
    const saved = await request('', undefined, 'GET')
    const target = saved.document.cards.find(card => card.id === 'video')
    target.input_bindings[0].source.position = 2
    await request('', { request_id: 'waiting', expected_revision: saved.revision, document: saved.document }, 'PUT')
    await page.reload()
    await openCanvasCard(page, 'video')
    const pending = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/precheck'))
    await page.getByRole('button', { name: '预检运行', exact: true }).click()
    const blocked = (await (await pending).json()).data
    assert.equal(blocked.can_run, false)
    assert.ok(blocked.diagnostics.some(d => d.code === 'OUTPUT_MISSING' && d.target.segment_id === 'second'), JSON.stringify(blocked.diagnostics))
    assert.deepEqual(blocked.input.media, [])
    assert.equal((await control({})).media_calls.length, 2)
  }
  console.log({ canvas: canvas.id, results })
} catch (error) {
  if (page) console.log(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
