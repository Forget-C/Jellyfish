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
  const before = await send(draft + '/context' + query, { revision: initial.revision, scene_id: 'b', note: '保留桌椅',
    shooting_notes: [{ id: 'manual', text: '手写内容', source_note_ids: ['one'] }] }, 'PUT')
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
  await button('保存共享解释').click()
  await page.getByText('终端固定在桌面', { exact: true }).waitFor()
  await select()
  await page.getByText('没有新增解释', { exact: true }).waitFor()
  await page.reload()
  await button('提炼解释').waitFor()
  const after = await read()
  assert.deepEqual(after.shooting_notes.map(note => note.text), ['手写内容', '终端固定在桌面', '仰拍工位'])
  assert.deepEqual(after.contexts, before.contexts)
  assert.deepEqual(after.scenes, before.scenes)
  assert.deepEqual(after.source_notes, before.source_notes)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.note_extractions.length, 4)
  for (const input of controls.note_extractions) {
    assert.ok(JSON.stringify(input).includes('终端不动'))
    assert.doesNotMatch(JSON.stringify(input), /未选说明|手写内容|保留桌椅|关机/)
  }
} finally {
  await cleanup()
}
