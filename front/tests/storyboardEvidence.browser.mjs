import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-evidence-', port: 4826, apiPort: 8826, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const control = api + '/test/runtime-controls'
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const text = '甲组。阿玉。乙组。窗。'
  const source_version = createHash('sha256').update(text).digest('hex')
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text,
    source_explanations: [{ id: 'rain', policy_version: 2, source_version, excerpt: '窗', start: 9, end: 10, text: '窗是旧木窗' }] })
  await send(path + query, { revision: 0, stage: 'configure', source_version,
    scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: 6 } },
      { id: 'b', title: '乙组', span: { start: 6, end: text.length } }] }, 'PUT')
  const save = async data => send(path + '/context' + query, { revision: (await read()).revision, scene_id: 'b', ...data }, 'PUT')
  await save({ note: '窗边停留', model_id: 'story-video-model', shooting_notes: [
    { id: 'chapter', text: '全程低机位' }, { id: 'window', text: '逆光', choice: 'delegate', scope: { start: 9, end: 10 } },
    { id: 'other', text: '全景', scope: { start: 0, end: 2 } }] })
  const cup = crypto.randomUUID()
  await save({ scope: 'object', object_id: cup, object_action: 'add', object_name: '杯子',
    object_kind: 'prop', choices: { [cup]: null } })
  const key = crypto.randomUUID()
  const added = await save({ scope: 'object', object_id: key, object_action: 'add', object_name: '小玉',
    object_kind: 'character', object_description: '暗红外套', choices: { [key]: 'object-browser-character' },
    expected_images: { [key]: 'object-browser-image' } })
  const [prop, actor] = added.contexts.b.objects
  const url = origin + '/projects/' + project + '?tab=chapters&canvases=costume&draft=' + id
  await page.goto(url + '&step=configure&scene=b')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('生成本场分镜').click()
  let run
  for (let i = 0; i < 120; i++) {
    run = (await read()).runs.find(item => item.scene_id === 'b')
    if (run?.review_status === 'passed') break
    await delay(150)
  }
  assert.equal(run?.review_status, 'passed', run?.error)
  const model = (await (await page.request.get(control)).json()).group_designs.find(item => item.script_text === '乙组。窗。')
  assert.equal(model.objects[1].description, '暗红外套')
  assert.equal(model.objects[1].manual_scene_id, 'b')
  assert.deepEqual(run.source_explanations, model.source_explanations)
  assert.deepEqual(run.shooting_notes, model.shooting_notes)
  assert.equal(model.shooting_notes.find(item => item.id === 'window').choice, 'delegate')
  assert.deepEqual(run.prepared_reference_ids, model.prepared_reference_ids)
  assert.equal(run.context.model_id, model.video_timing.model_id)
  assert.deepEqual(run.description_ids, model.objects.map(item => item.id))
  const evidence = page.getByRole('region', { name: '任务受理依据' })
  const check = async () => {
    await page.getByText('生成依据', { exact: true }).click()
    for (const value of ['乙组。窗。', '窗是旧木窗', '全程低机位', '逆光', '窗边停留', '暗红外套', '未关联原文', run.context.model_name]) {
      await evidence.getByText(value, { exact: true }).first().waitFor({ timeout: 4000 })
    }
    assert.ok((await evidence.getByRole('img', { name: '小玉的参考图' }).getAttribute('src')).includes('object-browser-image'))
    assert.doesNotMatch(await evidence.innerText(), /全景|白色风衣|关窗|透明玻璃杯|窗是新铁窗/)
    await evidence.getByText('未填写描述', { exact: true }).waitFor()
    assert.equal(await evidence.getByRole('img', { name: '杯子的参考图' }).count(), 0)
    assert.match(await evidence.innerText(), /未发送图片/)
  }
  await page.goto(url + '&step=progress&scene=b')
  await check()
  await send(studio + '/chapters/costume', { source_explanations: [{ id: 'rain', policy_version: 2,
    source_version, excerpt: '窗', start: 9, end: 10, text: '窗是新铁窗' }] }, 'PATCH')
  await save({ scope: 'note', note: '关窗' })
  await save({ scope: 'object', object_action: 'refresh', object_id: prop.id,
    object_description: '透明玻璃杯', choices: { [prop.id]: null } })
  await save({ scope: 'shared_notes', shooting_notes: [{ id: 'chapter', text: '改用平视' }] })
  const changed = await save({ scope: 'object', object_action: 'refresh', object_id: actor.id, object_description: '白色风衣',
    choices: { [actor.id]: 'costume-character' }, expected_images: { [actor.id]: 'costume-image' } })
  await send(path + '/video-model' + query, { revision: changed.revision, scene_id: 'b', model_id: null }, 'PUT')
  assert.equal(changed.runs.length, 0)
  assert.equal(changed.comparison_evidence.b.task_id, run.task_id)
  await page.goto(url + '&step=progress&scene=b&task=' + run.task_id)
  await check()
  await page.getByText('查看配置差异', { exact: true }).click()
  const diff = page.getByRole('region', { name: '当前配置差异' })
  for (const value of ['关窗', '改用平视', '白色风衣', '透明玻璃杯', '窗是新铁窗', '仅生成分镜设计']) assert.ok((await diff.innerText()).includes(value), value)
  assert.ok((await diff.getByRole('img', { name: '小玉的参考图' }).getAttribute('src')).includes('costume-image'))
  assert.equal(await button('创建画布').count(), 0)
  for (const [name, id] of [['对象参考', 'references-b'], ['拍摄解释', 'notes-b'], ['目标视频模型', 'model-b']]) {
    await button('修改配置 · ' + name).click()
    await page.waitForURL(/step=configure/)
    await page.waitForFunction(id => document.activeElement?.id === id, id, { timeout: 4000 })
    await button('分镜生成').click()
    await check()
  }
  console.log('Task evidence passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
