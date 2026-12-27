import { openCanvasCard, closeCanvasDetails, toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const fixture = join(await browserOutput('s10a-history-clip-'), 'clip.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=8',
  '-c:v', 'libx264', '-y', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-check-history-', port: 19380, apiPort: 18380, env: { CANVAS_HISTORY_CHECK: '1', CANVAS_DIRECT_CHECK: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
const page = await device()
const controls = api + '/test/runtime-controls'
const { send } = storyboardRequests(page, controls)
try {
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query

  const edge = source_card => ({ id: 'edge-' + source_card, source_card,
    source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
  const save = ({ revision, document }) => send(path, { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  document.cards.push({ id: 'sun', type: 'model.image', model_id: 'story-image-model',
    prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
    config: { count: 3, target_ratio: '16:9', resolution_profile: 'standard' } },
  { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: [{ position_id: 'first', purpose: 'start_frame' }],
    productions: [{ model_card_id: 'sun', position_id: 'first', role: 'start_frame' }] },
  { id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
    acceptance_requirements: [{ id: 'light', content: '确认光线' }] })
  document.edges = [edge('sun')]
  document.input_order = { check: { check_basis: ['edge-sun'] } }
  await save({ revision: 0, document })
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const runs = []
  for (let batch = 1; batch <= 5; batch++) {
    const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id: 'sun' })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
    let run
    for (let i = 0; i < 100; i++) {
      run = (await send(endpoint('/runtime'))).runs.find(item => item.id === run_id)
      if (run?.lifecycle === 'finished') break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)

    runs.push(run)
  }
  const second = runs[1]
  const latest = (await send(endpoint('/runtime'))).current_outputs.sun
  assert.ok(JSON.stringify(latest).includes(runs[4].nodes[0].outputs[1].file_id))
  const selected = { card_id: 'sun', file_id: second.nodes[0].outputs[1].file_id,
    run_id: second.id, position: 1, modality: 'image' }
  const position = data => data.document.cards.find(card => card.id === 'door').production_positions[0]
  const before = await send(path)
  position(before).selection = selected
  await save(before)
  const download = await page.request.get(studio + '/files/' + selected.file_id + '/download')
  assert.ok(download.ok())
  assert.ok((await download.body()).length)
  await page.goto(origin + '/canvases')
  await page.getByRole('button', { name: /新建画布/ }).waitFor()
  const url = origin + '/projects/canvas-project/chapters/retained/canvases/' + id
  await page.goto(url)
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收' }).click()

  await page.getByText(/历史成果.*另存.*内容卡/).first().waitFor({ timeout: 3500 })
  await closeCanvasDetails(page)
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  const record = await openRunHistoryRecord(history, { cardId: 'sun', runId: second.id })
  await record.getByRole('button', { name: '预览输出 2', exact: true }).click()
  assert.deepEqual((await send(path)).document.cards.map(card => card.id), document.cards.map(card => card.id))
  await record.getByRole('button', { name: '另存为图片内容卡', exact: true }).click()
  await record.getByRole('status').filter({ hasText: '已另存为独立内容卡' }).waitFor()
  await page.goto('about:blank')
  const saved = await send(path)
  const copy = saved.document.cards.find(card => card.type === 'content.image')
  assert.equal(copy.file_id, second.nodes[0].outputs[1].file_id)
  assert.equal(copy.origin.run_id, second.id)
  assert.equal(copy.origin.position, 1)
  assert.deepEqual(saved.document.edges.map(row => row.source_card), ['sun'])
  saved.document.edges.push(edge(copy.id))
  saved.document.input_order.check.check_basis.push('edge-' + copy.id)
  saved.document.display_titles = { ['card:' + copy.id]: '旧日光' }
  await save(saved)
  const checkCopy = async () => {
    await page.goto(url)
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '产物验收' }).click()
    await page.getByRole('combobox', { name: /生成目标|验收目标/ }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('旧日光', { exact: true }).click()
    const report = await run('验收内容')
    await page.goto('about:blank')
    return report
  }
  assert.deepEqual((await send(controls)).check_calls, [])
  const run = async name => {
    const response = page.waitForResponse(r => r.url().includes('/checks/') && r.request().method() === 'POST')
    await page.getByRole('button', { name, exact: true }).click()
    const accepted = await response
    const body = accepted.request().postDataJSON()
    assert.equal(body.expected_calls, 1)
    assert.equal(body.check_model_id, 'view')
    const receipt = await accepted.json()
    assert.ok(receipt.data, JSON.stringify(receipt))
    for (let i = 0; i < 60; i++) {
      const report = (await send(endpoint('/checks/check/reports'))).find(row => row.id === receipt.data.id)
      if (report?.results?.length) return report
      if (report?.executions?.some(row => row.status === 'failed')) assert.fail(JSON.stringify(report.executions))
      await page.waitForTimeout(150)
    }
    assert.fail(JSON.stringify(await send(endpoint('/checks/check/reports'))).slice(-1500))
  }

  const original = await checkCopy()
  assert.equal(original.content.file_id, copy.file_id)
  assert.deepEqual((await send(controls)).check_calls[0].pixels, [[2, 1, 128]])
  const red = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: 'red.png', mimeType: 'image/png', buffer: red },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id

  const changed = await send(path)
  changed.document.cards.find(card => card.id === copy.id).file_id = file_id
  await save(changed)
  assert.equal((await page.request.delete(studio + '/files/' + file_id)).status(), 409)
  const replacement = await checkCopy()
  assert.equal(replacement.content.file_id, file_id)
  const calls = (await send(controls)).check_calls
  assert.equal(calls.length, 2)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + file_id + '/download')).body(), red)
  // The vision adapter may re-encode the observation. Verify one red image and its exact stored original separately.
  assert.equal(calls[1].pixels.length, 1)
  const [r, g, b] = calls[1].pixels[0]
  assert.ok(r >= 250 && g <= 3 && b <= 3)
  assert.ok(!JSON.stringify(calls[1]).includes('晴空'))
  const reports = await send(endpoint('/checks/check/reports'))
  assert.equal(reports.length, 2)
  assert.equal(reports.find(row => row.id === replacement.id).content.file_id, file_id)
  assert.equal(reports.find(row => row.id === original.id).content.file_id, copy.file_id)
  assert.deepEqual((await send(path)).document.cards.find(card => card.id === copy.id).origin, copy.origin)
  assert.deepEqual(position(await send(path)).selection, selected)
  assert.deepEqual((await send(endpoint('/runtime'))).current_outputs.sun, latest)
  await page.goto(url)
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '画布成果' })
  await panel.getByRole('button', { name: '镜头选片' }).click()
  await panel.getByRole('button', { name: '试看 · ' + selected.file_id.slice(0, 8) }).click()
  await panel.getByText('原输入与依据').click()
  await panel.getByText(original.results[0].message, { exact: true }).first().waitFor({ timeout: 5000 })
  assert.equal(await panel.locator('[data-report-id]').count(), 1)
  assert.equal(await panel.locator('[data-report-id]').getAttribute('data-report-id'), original.id)
  assert.equal((await send(controls)).check_calls.length, 2)
  console.log('PASS historical copy then replacement', id, calls.map(row => row.pixels))
} catch (error) {
  console.log(JSON.stringify((await send(controls)).check_calls).slice(-800))
  console.log((await page.locator('body').innerText()).slice(-900))
  throw error
} finally {
  await cleanup()
}
