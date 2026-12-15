import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-note-scenes-', port: 5509, apiPort: 9509, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const query = '?project_id=canvas-project'
  const draft = studio + '/chapters/note-scenes/storyboard-drafts/' + randomUUID()
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(draft + query)
  const titles = ['清晨', '正午', '黄昏', '入夜', '黎明']
  const parts = titles.map(title => '甲组。' + title + '。')
  const text = parts.join('')
  const scenes = titles.map((title, i) => ({ id: 's' + i, title, span: { start: i * 6, end: i * 6 + 6 } }))
  await send(studio + '/chapters', { id: 'note-scenes', project_id: 'canvas-project', title: '光线', index: 0, raw_text: text })
  const initial = await send(draft + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  const original = await send(draft + '/context' + query, { revision: initial.revision, scene_id: 's0', note: '保留窗框',
    shooting_notes: [{ id: 'light', text: '保持侧光' }, { id: 'shadow', text: '窗外有影', scope: { start: 4, end: 15 }, excluded: ['s0'] }] }, 'PUT')
  for (const patch of [{ scene_ids: [] }, { scene_ids: ['missing'] }, { scene_ids: ['s1', 's1'] },
    { scene_ids: ['s0'], scope: { start: 0, end: 2 } }, { id: 'shadow' }]) {
    const response = await page.request.put(draft + '/context' + query, { data: {
      revision: original.revision, scene_id: 's0', scope: 'shared_notes', shooting_note_id: 'light',
      shooting_notes: [{ id: 'light', text: '无效范围', ...patch }],
    } })
    assert.equal(response.status(), 422)
  }
  assert.deepEqual((await read()).shooting_notes, original.shooting_notes)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('原文与解释').click()
  const row = page.getByRole('article').filter({ hasText: '保持侧光' })
  const edit = row.getByRole('button', { name: '编辑解释' })
  await edit.click()
  await button('指定场次').click()
  const list = page.getByRole('group', { name: '指定场次' })
  await list.getByRole('button', { name: '全选', exact: true }).click()
  const search = list.getByRole('textbox', { name: '搜索场次' })
  await search.fill('正午')
  assert.equal(await list.getByRole('checkbox').count(), 1)
  await list.getByRole('checkbox', { name: /正午/ }).uncheck()
  await search.fill('')
  await list.getByRole('checkbox', { name: /入夜/ }).uncheck()
  await button('保存共享解释').click()
  await edit.waitFor()
  await page.reload()
  await edit.waitFor()
  await row.getByText(/适用 3 场.*清晨、黄昏、黎明/).waitFor()
  await edit.click()
  await button('适用全章').click()
  await button('取消编辑').click()
  const saved = await read()
  assert.deepEqual(saved.shooting_notes[0].scene_ids, ['s0', 's2', 's4'])
  assert.deepEqual(saved.shooting_notes[1], original.shooting_notes[1])
  assert.equal(saved.contexts.s0.note, '保留窗框')
  await button('生成分镜（5 场）').click()
  let calls
  for (let i = 0; i < 150; i++) {
    calls = (await (await page.request.get(api + '/test/runtime-controls')).json()).group_designs ?? []
    if (calls.length >= 5) break
    await delay(100)
  }
  const received = parts.map(part => calls.find(item => item.script_text === part)?.shooting_notes.map(note => note.text))
  assert.deepEqual(received, [['保留窗框', '保持侧光'], ['窗外有影'], ['保持侧光', '窗外有影'], [], ['保持侧光']])
  await button('分镜配置').click()
  if (await button('原文与解释').isVisible()) await button('原文与解释').click()
  await edit.click()
  await button('适用全章').click()
  await button('保存共享解释').click()
  const impact = page.getByRole('dialog', { name: '核对改稿影响' })
  await impact.waitFor()
  assert.match(await impact.innerText(), /直接影响 · 正午、入夜/)
  await impact.getByRole('button', { name: /取.*消/ }).click()
  assert.equal((await read()).runs.length, 5)
  await button('保存共享解释').click()
  await impact.getByRole('button', { name: '确认改稿' }).click()
  await edit.waitFor()
  assert.deepEqual((await read()).runs.map(item => item.scene_id).sort(), ['s0', 's2', 's4'])
} finally {
  await cleanup()
}
