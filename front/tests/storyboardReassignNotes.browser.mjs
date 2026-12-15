import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-note-redivide-', port: 5514, apiPort: 9514, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const query = '?project_id=canvas-project'
  const draft = studio + '/chapters/note-redivide/storyboard-drafts/' + randomUUID()
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(draft + query)
  const parts = ['甲组。开机。', '乙组。关机。', '甲组。待机。']
  const text = parts.join('')
  const scenes = [{ id: 'a', title: '开始', span: { start: 0, end: 3 } },
    { id: 'b', title: '按键', span: { start: 3, end: 6 } },
    { id: 'c', title: '关机', span: { start: 6, end: 12 } },
    { id: 'd', title: '待机', span: { start: 12, end: 18 } }]
  await send(studio + '/chapters', { id: 'note-redivide', project_id: 'canvas-project', title: '工位', index: 0, raw_text: text })
  const initial = await send(draft + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  const original = await send(draft + '/context' + query, { revision: initial.revision, scene_id: 'c', scope: 'shared_notes',
    shooting_notes: [
      { id: 'manual', text: '桌灯不动', scene_ids: ['c', 'd'], excluded: ['d'] },
      { id: 'scope', text: '玻璃反射', scope: { start: 13, end: 15 } },
      { id: 'lost', text: '禁止逆光', excluded: ['a'] },
      { id: 'gone', text: '人物站左侧', scene_ids: ['b'] },
    ] }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const redivide = async () => {
    await button('场次划分').click()
    await button('重新划分').click()
    await button('放弃候选').waitFor()
    await button('查看影响范围').click()
    await page.getByText(/解释范围需核对.*禁止逆光.*人物站左侧/).waitFor({ timeout: 3000 })
  }
  await redivide()
  await button('放弃候选').click()
  await button('查看场次 · 关机').waitFor()
  assert.deepEqual((await read()).shooting_notes, original.shooting_notes)
  await redivide()
  await button('确认划分').click()
  await button('查看场次 · 关机').waitFor()
  await page.reload()
  await button('原文与解释').click()
  const saved = await read()
  assert.deepEqual(saved.shooting_notes.slice(0, 2), original.shooting_notes.slice(0, 2))
  assert.deepEqual(saved.shooting_notes.slice(2).map(row => row.choice), ['review', 'review'])
  await page.getByText(/原排除场次.*开始/).waitFor()
  await page.getByText(/原指定场次.*按键/).waitFor()
  await button('生成分镜（3 场）').click()
  let calls
  for (let i = 0; i < 150; i++) {
    calls = (await (await page.request.get(api + '/test/runtime-controls')).json()).group_designs ?? []
    if (calls.length >= 3) break
    await delay(100)
  }
  assert.deepEqual(parts.map(part => calls.find(item => item.script_text === part)?.shooting_notes.map(note => note.text)),
    [[], ['桌灯不动'], ['玻璃反射']])
} finally {
  await cleanup()
}
