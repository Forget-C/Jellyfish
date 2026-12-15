import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-consent-', port: 5942, apiPort: 9942,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device({ viewport: { width: 1366, height: 768 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const query = '?project_id=canvas-project'
  const raw_text = '静候五秒。转身。站定。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const scenes = [
    { id: 'a', title: '静候', span: { start: 0, end: 5 } },
    { id: 'b', title: '转身', predecessor_id: 'a', span: { start: 5, end: 8 } },
    { id: 'c', title: '站定', predecessor_id: 'b', span: { start: 8, end: 11 } },
  ]
  await send(studio + '/chapters', { id: 'consent', project_id: 'canvas-project', title: '承接授权', index: 1, raw_text })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    const id = crypto.randomUUID()
    const path = studio + '/chapters/consent/storyboard-drafts/' + id
    await send(path + query, { revision: 0, stage: 'configure', source_version, scenes }, 'PUT')
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=consent&draft=' + id)
    await button('生成分镜（3 场）').click()
    await button('处理待办（1）').click()
    return path
  }
  const path = await open()
  const note = page.getByLabel('转身承接说明')
  await note.fill('灰色风衣仍然湿透')
  const before = (await send(controls)).model_names.length
  assert.deepEqual((await send(path + query)).waiting_scene_ids, ['b', 'c'])
  await button('保存说明').click()
  await button('确认改稿').click()
  await button('确认承接状态').waitFor({ state: 'hidden' })
  await page.getByText('已保存', { exact: true }).first().waitFor()
  await page.reload()
  await note.waitFor()
  assert.equal(await note.inputValue(), '灰色风衣仍然湿透')
  assert.deepEqual((await send(path + query)).waiting_scene_ids, [])
  assert.equal((await send(controls)).model_names.length, before)
  await note.fill('风衣已脱下')
  await button('保存并继续生成').click()
  const scope = page.getByRole('dialog', { name: '核对承接与生成范围' })
  await scope.getByText('仅生成「转身」').waitFor()
  await scope.getByText('风衣已脱下').waitFor()
  assert.equal((await send(controls)).model_names.length, before)
  const generated = page.waitForRequest(r => r.method() === 'POST' && r.postDataJSON()?.continuity?.text === '风衣已脱下')
  await scope.getByRole('button', { name: '确认生成' }).click()
  const posted = await generated
  await page.getByText('2/3', { exact: true }).waitFor()
  await page.reload()
  const result = await send(path + query)
  assert.equal(result.scenes[1].continuity_text, '风衣已脱下')
  assert.equal(result.runs[1].continuity.text, '风衣已脱下')
  assert.deepEqual(result.waiting_scene_ids, [])
  const after = await send(controls)
  assert.deepEqual(after.continuity_inputs.map(input => input.text), ['风衣已脱下'])
  await send(posted.url(), posted.postDataJSON())
  assert.equal((await send(controls)).model_names.length, after.model_names.length)
  const existing = await open()
  const prior = await send(existing + query)
  const llm = api + '/api/v1/llm'
  const current = await send(llm + '/models/' + (await send(llm + '/model-settings')).default_text_model_id)
  const other = await send(llm + '/models', {
    id: 'replacement-id', name: 'replacement-text', category: 'text', provider_id: current.provider_id,
  })
  await send(llm + '/model-settings', { default_text_model_id: other.id }, 'PUT')
  await button('确认承接状态').click()
  await button('创建画布').waitFor()
  const completed = await send(existing + query)
  assert.deepEqual(completed.runs[1].continuity, { scene_id: 'a', task_id: prior.runs[0].task_id, text: '静候五秒。' })
  assert.deepEqual(completed.waiting_scene_ids, [])
  assert.deepEqual([...new Set((await send(controls)).model_names)], [current.name])
  const abandoned = await open()
  const state = await send(abandoned + query)
  const calls = (await send(controls)).model_invocations
  const confirm = { scene_id: 'b', confirm_continuity: true, request_id: crypto.randomUUID(),
    continuity: { scene_id: 'a', task_id: state.runs[0].task_id, text: '静候五秒。' } }
  await assert.rejects(send(abandoned + '/generate' + query, { ...confirm, revision: state.revision,
    continuity: { ...confirm.continuity, text: '改动后的末态' } }), /前场状态已变化/)
  const off = await send(abandoned + query, { revision: state.revision, stage: 'configure', source_version,
    scenes: scenes.map(scene => ({ ...scene, selected: scene.id !== 'b' })) }, 'PUT')
  const on = await send(abandoned + query, { revision: off.revision, stage: 'configure', source_version, scenes }, 'PUT')
  assert.deepEqual(on.waiting_scene_ids, [])
  await assert.rejects(send(abandoned + '/generate' + query, { ...confirm, revision: on.revision }), /等待授权已变化/)
  assert.equal((await send(controls)).model_invocations, calls)
} finally { await cleanup() }
