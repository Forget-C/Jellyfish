import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-extract-notes-', port: 5512, apiPort: 9512, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const query = '?project_id=canvas-project'
  const draft = studio + '/chapters/pick/storyboard-drafts/' + randomUUID()
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(draft + query)
  const raw_text = '终端。关机。终端不动。未选说明。'
  await send(studio + '/chapters', { id: 'pick', project_id: 'canvas-project', title: '工位', index: 0, raw_text })
  const initial = await send(draft + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(raw_text).digest('hex'),
    scenes: [{ id: 'a', title: '开机', span: { start: 0, end: 3 } }, { id: 'b', title: '结束', span: { start: 3, end: 6 } }],
    source_notes: [{ id: 'one', category: 'continuity', span: { start: 6, end: 11 } },
      { id: 'two', span: { start: 11, end: raw_text.length } }],
  }, 'PUT')
  const withObject = await send(draft + '/context' + query, {
    revision: initial.revision, scene_id: 'a', scope: 'object', object_action: 'add',
    object_id: 'terminal', object_kind: 'prop', object_name: '终端', choices: { terminal: null },
  }, 'PUT')
  const terminal = withObject.contexts.a.objects[0].id
  const configured = await send(draft + '/context' + query, { revision: withObject.revision, scene_id: 'b', note: '保留桌椅',
    shooting_notes: [{ id: 'manual', text: '手写内容', source_note_ids: ['one'], excluded: ['b'],
      target: { story_id: terminal } }] }, 'PUT')
  const before = await send(draft + query, {
    revision: configured.revision, source_version: configured.source_version, stage: 'configure',
    scenes: configured.scenes.map((scene, i) => ({ ...scene, id: 'new' + i, title: '第' + (i + 3) + '场' })),
  }, 'PUT')
  assert.deepEqual(before.shooting_notes, configured.shooting_notes)
  assert.deepEqual(before.scenes.map(scene => scene.id), ['a', 'b'])
  const invalid = await page.request.put(draft + '/context' + query, { data: {
    revision: before.revision, scope: 'shared_notes', scene_id: 'a',
    shooting_notes: [{ id: 'unknown', text: '未出现', target: { story_id: 'missing' } }],
  } })
  assert.equal(invalid.status(), 422)
  for (const source_note_ids of [[], ['missing'], ['one', 'one']]) {
    const response = await page.request.post(draft + '/note-extraction' + query + '&request_id=' + randomUUID(), {
      data: { revision: before.revision, source_note_ids },
    })
    assert.equal(response.status(), 422)
  }
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('原文与解释').click()
  const select = async () => {
    await button('提炼解释').click()
    const choice = page.getByRole('checkbox', { name: /终端不动/ })
    await choice.check()
    await button('开始提炼').click()
  }
  await page.request.post(api + '/test/runtime-controls', { data: { inspect_budget: true } })
  await select()
  await button('重试提炼').click()
  const { budget_calls } = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.match(budget_calls[0], /模型请求 0\/5.*执行时间 .*\/120 秒.*自主修正 0\/2/)
  await button('放弃建议').click()
  assert.deepEqual((await read()).shooting_notes, before.shooting_notes)
  await select()
  await button('应用提炼结果').click()
  await button('应用提炼结果').waitFor({ state: 'hidden' })
  const saved = await read()
  assert.deepEqual(saved.shooting_notes.map(note => [note.text, note.choice]), [
    ['手写内容', 'adopt'], ['终端不动', 'adopt'], ['仰拍工位', 'review'],
  ])
  await page.getByRole('article').filter({ has: page.getByText('终端不动', { exact: true }) })
    .getByRole('button', { name: '编辑解释' }).click()
  await page.getByRole('textbox', { name: '解释内容' }).fill('终端固定在桌面')
  await page.getByRole('textbox', { name: '方案实现' }).fill('用固定机位保持终端位置', { timeout: 2500 })
  await page.getByRole('combobox', { name: '适用对象或形象' }).click({ timeout: 2500 })
  await page.getByText(/形象 · 终端 · 默认形象.*第3场/).click()
  await button('保存共享解释').click()
  await page.getByText('终端固定在桌面', { exact: true }).waitFor()
  await page.getByRole('article').filter({ hasText: '终端固定在桌面' }).getByText('适用 1 场 · 第3场').waitFor()
  await select()
  await page.getByText('没有新增解释', { exact: true }).waitFor()
  await page.reload()
  await button('提炼解释').waitFor()
  const after = await read()
  assert.deepEqual(after.shooting_notes.map(note => note.text), ['手写内容', '终端固定在桌面', '仰拍工位'])
  assert.deepEqual(after.shooting_notes[1].target, { story_id: terminal, appearance_id: 'default' })
  assert.equal(after.shooting_notes[1].implementation, '用固定机位保持终端位置')
  assert.equal(after.shooting_notes[1].explicit, false)
  assert.equal(after.shooting_notes[1].extracted_text, '终端不动')
  assert.deepEqual(after.shooting_notes[0], configured.shooting_notes[0])
  assert.deepEqual(after.contexts, before.contexts)
  assert.deepEqual(after.scenes, before.scenes)
  assert.deepEqual(after.source_notes, before.source_notes)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.note_extractions.length, 4)
  for (const input of controls.note_extractions) {
    assert.ok(JSON.stringify(input).includes('终端不动'))
    assert.doesNotMatch(JSON.stringify(input), /未选说明|手写内容|保留桌椅|关机/)
  }
  // 同名对象分属两套制作身份，按实际方案对象确定任务与交付镜头。
  const script = '阿青进门。阿青换装。'
  const id = randomUUID()
  const flow = studio + '/chapters/look/storyboard-drafts/' + id
  await send(studio + '/chapters', { id: 'look', project_id: 'canvas-project', title: '同名', index: 1, raw_text: script })
  let plan = await send(flow + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(script).digest('hex'),
    scenes: [{ id: 'in', title: '进门', span: { start: 0, end: 5 } }, { id: 'change', title: '换装', span: { start: 5, end: 10 } }],
  }, 'PUT')
  for (const scene of plan.scenes) {
    const key = randomUUID()
    plan = await send(flow + '/context' + query, { revision: plan.revision, scene_id: scene.id, scope: 'object',
      object_action: 'add', object_id: key, object_kind: 'character', object_name: '阿青', choices: { [key]: null } }, 'PUT')
  }
  const actor = plan.contexts.in.objects[0].id
  await send(flow + '/context' + query, { revision: plan.revision, scene_id: 'in', scope: 'shared_notes',
    shooting_notes: [{ id: 'costume', text: '保留衣领',
      implementation: '侧逆光' }] }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=look&draft=' + id)
  await button('原文与解释').click()
  await button('编辑解释').click()
  await page.getByRole('combobox', { name: '适用对象或形象' }).click()
  await page.getByText(/形象 · 阿青 · 默认形象.*进门/).click({ timeout: 3000 })
  await button('保存共享解释').click()
  await page.getByText('适用 1 场 · 进门', { exact: true }).waitFor()
  await button('生成分镜（2 场）').click()
  await page.getByText('待创建画布', { exact: true }).first().waitFor()
  const finished = await send(flow + query)
  assert.deepEqual(finished.runs[0].shooting_notes[0].target_member_ids, [actor])
  assert.equal(finished.runs[0].shooting_notes[0].implementation, '侧逆光')
  assert.deepEqual(finished.runs[1].shooting_notes, [])
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + finished.canvas_id)
  const { document } = await send(studio + '/generation-canvases/' + finished.canvas_id + query)
  const note = document.cards.find(card => card.text === '保留衣领\n方案实现 · 侧逆光')
  assert.deepEqual(document.storyboard.origins[note.id].applicability.shot_ids, [document.storyboard.shots[0].shot_id])
} finally {
  await cleanup()
}
