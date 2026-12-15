import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-note-links-', port: 5510, apiPort: 9510, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const query = '?project_id=canvas-project'
  const draft = studio + '/chapters/sources/storyboard-drafts/' + randomUUID()
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const a = '终端开机。', b = '等待。'.repeat(800), first = '终端留在原位。', second = '场记：终端不移动。'
  const raw_text = a + b + first + second
  await send(studio + '/chapters', { id: 'sources', project_id: 'canvas-project', title: '场记', index: 0, raw_text })
  const initial = await send(draft + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(raw_text).digest('hex'),
    scenes: [{ id: 'a', title: '开机', span: { start: 0, end: a.length } },
      { id: 'b', title: '等待', span: { start: a.length, end: a.length + b.length } }],
    source_notes: [{ id: 'one', span: { start: a.length + b.length, end: raw_text.length - second.length } },
      { id: 'two', span: { start: raw_text.length - second.length, end: raw_text.length } }],
  }, 'PUT')
  const context = { revision: initial.revision, scene_id: 'a', note: '工位左侧' }
  for (const ids of [['missing'], ['one', 'one']]) {
    const response = await page.request.put(draft + '/context' + query, { data: {
      ...context, shooting_notes: [{ id: 'manual', text: '无效关联', source_note_ids: ids }],
    } })
    assert.equal(response.status(), 422)
  }
  await send(draft + '/context' + query, { ...context, shooting_notes: [
    { id: 'fact', text: '终端不离桌', scene_ids: ['a'], source: 'check', explicit: true, source_note_ids: ['one', 'two'] },
    { id: 'design', text: '终端特写', scene_ids: ['b'], source: 'check', choice: 'review', source_note_ids: ['two'] },
    { id: 'manual', text: '保持安静' },
  ] }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('原文与解释').click()
  const source = page.getByRole('region', { name: '原文正文' })
  const list = page.getByRole('region', { name: '解释列表' })
  const fact = list.getByRole('article').filter({ hasText: '终端不离桌' })
  await fact.getByText(/原文明示/).waitFor()
  await list.getByText(/用户填写/).waitFor()
  assert.equal(await list.getByText('终端特写').count(), 0)
  await page.getByRole('combobox', { name: '解释范围' }).click()
  await page.getByText('待核对', { exact: true }).last().click()
  await list.getByText(/AI 建议/).waitFor()
  assert.equal(await fact.count(), 0)
  await list.getByRole('button', { name: '定位说明 2 原文' }).click()
  await source.getByText(second, { exact: true }).click()
  await fact.waitFor()
  await list.getByText('终端特写').waitFor()
  assert.equal(await list.getByText('保持安静').count(), 0)
  await fact.getByRole('button', { name: '编辑解释' }).click()
  const field = page.getByRole('textbox', { name: '解释内容' })
  await field.fill('终端固定于工位')
  const top = await source.evaluate(node => node.scrollTop)
  assert.ok(top > 0)
  await button('定位适用场次 · 开机').click()
  await source.getByRole('button', { pressed: true }).filter({ hasText: a }).waitFor()
  await button('返回解释').click()
  assert.equal(await field.inputValue(), '终端固定于工位')
  assert.equal(await source.evaluate(node => node.scrollTop), top)
  assert.equal(await list.getByRole('article').count(), 2)
  await button('保存共享解释').click()
  await list.getByText('终端固定于工位').waitFor()
  const saved = await send(draft + query)
  assert.equal(saved.raw_text, raw_text)
  assert.deepEqual(saved.shooting_notes[0].source_note_ids, ['one', 'two'])
  assert.deepEqual(saved.shooting_notes[0].scene_ids, ['a'])
  assert.equal(saved.contexts.a.note, '工位左侧')
  assert.equal(saved.shooting_notes[0].source, 'user')
  assert.equal(saved.shooting_notes[0].explicit, false)
  await list.getByRole('article').filter({ hasText: '终端特写' }).getByRole('button', { name: '编辑解释' }).click()
  await button('解释操作').click()
  await page.getByRole('menuitem', { name: '移除解释' }).click()
  await button('保存共享解释').click()
  await button('保存共享解释').waitFor({ state: 'hidden' })
  const after = await send(draft + query)
  assert.equal(after.raw_text, raw_text)
  assert.deepEqual(after.source_notes, initial.source_notes)
  assert.deepEqual(after.shooting_notes.map(note => note.id), ['fact', 'manual'])
} finally {
  await cleanup()
}
