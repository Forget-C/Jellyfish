import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'shot-planning-', port: 19314, apiPort: 18314, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_PLANNING: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const subject = user => send(controls, { subject: ['default', user] })
  await subject('admin')
  await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '试拍', index: 1, raw_text: '' })
  const row = (view, index) => view.getByRole('row').filter({
    has: view.getByRole('button', { name: index + '. 试拍 · 编辑章节', exact: true }),
  })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await row(page, 1).getByText('0 张画布', { exact: true }).waitFor()
  await row(page, 1).getByRole('button', { name: '画布', exact: true }).click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await page.waitForURL(/projects\/canvas-project\/chapters\/trial\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  const read = () => send(studio + '/generation-canvases/' + id + '?project_id=canvas-project')
  const initial = await read()
  const shot = { id: 'door', name: '开门', type: 'direction.shot', estimated_duration: { text: '5秒' } }
  const endpoint = studio + '/generation-canvases/' + id + '?project_id=canvas-project'
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, ...initial.document.cards] } }, 'PUT')
  const open = async () => {
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button('只规划').click()
  }
  const provider = status => send(api + '/api/v1/llm/providers/planning-video-provider', { status }, 'PATCH')
  await provider('disabled')
  await open()
  await page.getByText(/提示词限制未知/).waitFor()
  await page.getByText('手工安排', { exact: true }).first().waitFor()
  await button('保留安排').click()
  const save = async () => {
    await closeCanvasDetails(page)
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    return (await read()).document.cards[0].production_positions[0]
  }
  const manual = await save()
  assert.equal(manual.purpose, 'video')
  assert.equal(manual.video_plan, undefined)
  await provider('active')
  const settings = api + '/api/v1/llm/model-settings'
  await send(settings, { default_text_model_id: (await send(settings)).default_text_model_id,
    default_video_model_id: 'planning-default' }, 'PUT')
  await open()
  await page.getByText('viduq2', { exact: true }).first().waitFor()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await page.getByRole('combobox', { name: '规划视频模型' }).click()
  await page.getByRole('option', { name: 'viduq2-pro' }).click()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await button('保留安排').click()
  const saved = await save()
  assert.equal(saved.position_id, manual.position_id)
  assert.equal(saved.video_plan.capability.model_id, 'planning-alternate')
  assert.equal(saved.video_plan.config.seconds, 5)
  await open()
  await page.getByText('viduq2-pro', { exact: true }).first().waitFor()
  const result = await read()
  assert.equal(result.document.cards.length, initial.document.cards.length + 1)
  await button('取消').last().click()
  const update = (document, expected_revision = result.revision) => ({ request_id: crypto.randomUUID(), expected_revision, document })
  const changePositions = production_positions => ({ ...result.document, cards: [
    { ...result.document.cards[0], production_positions }, ...result.document.cards.slice(1),
  ] })
  for (const invalid of [{ ...saved, purpose: 'audio' }, { ...saved, video_plan: { ...saved.video_plan, model_id: 'wrong' } }]) {
    const rejected = await page.request.put(endpoint, { data: update(changePositions([invalid])) })
    assert.equal(rejected.status(), 422)
  }
  const first = { ...saved, purpose: 'segment', handoff: '站定' }
  const second = { purpose: 'segment', position_id: 'second', start: '站定' }
  const split = changePositions([first, second])
  split.cards[0].productions = [{ role: 'segment', position_id: 'second', model_card_id: 'linked' }]
  split.cards.push({ id: 'linked', type: 'model.video', model_id: 'planning-default', config: { seconds: 5, resolution: '720p' },
    prompt: { segments: [{ id: 'p', kind: 'text', text: '站定' }] } })
  await send(endpoint, update(split), 'PUT')
  const compiled = page.waitForResponse(response => response.url().includes('/cards/linked/compile'))
  await open()
  const preview = (await (await compiled).json()).data
  assert.equal(preview.text, '站定')
  assert.equal(preview.can_run, true, JSON.stringify(preview.diagnostics))
  await page.getByRole('spinbutton', { name: '规划秒数' }).last().fill('6')
  await page.getByText(/请核对时长档位/).waitFor()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await page.getByRole('spinbutton', { name: '规划秒数' }).last().fill('5')
  await page.getByText('单段可拍', { exact: true }).nth(1).waitFor()
  await button('保留安排').click()
  await save()
  const segments = (await read()).document.cards[0].production_positions
  assert.deepEqual(segments.map(item => item.video_plan.model_id), ['planning-alternate', 'planning-default'])
  assert.equal(segments[0].handoff, segments[1].start)
  const checked = await send(studio + '/generation-canvases/' + id + '/precheck?project_id=canvas-project', { card_id: 'linked' })
  assert.equal(checked.can_run, true, JSON.stringify(checked.diagnostics))
  assert.equal(checked.input.text, preview.text)
  assert.deepEqual(checked.execution_nodes, ['linked'])
  await page.reload()
  await page.locator('article[data-card-id="door"]').press('Enter')
  await button('添加备选拍法').click()
  await button('确认范围').click()
  await button('只规划').click()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await button('保留安排').click()
  await save()
  const finalShot = (await read()).document.cards[0]
  assert.deepEqual(finalShot.production_positions, segments)
  assert.equal(finalShot.alternatives[0].production_positions[0].video_plan.model_id, 'planning-default')
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Shot planning passed', id)
} finally { await cleanup() }
