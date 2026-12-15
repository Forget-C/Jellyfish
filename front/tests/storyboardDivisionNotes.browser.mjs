import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-division-notes-', port: 5511, apiPort: 9511, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const response = await page.request.post(studio + '/chapters', { data: {
    id: 'station', project_id: 'canvas-project', index: 0, title: '工位',
    raw_text: '甲组。开机。乙组。关机。场记：终端全程留在工位。制作版本 2。',
  } })
  assert.ok(response.ok(), await response.text())
  const read = async () => {
    const id = new URL(page.url()).searchParams.get('draft')
    const res = await page.request.get(studio + '/chapters/station/storyboard-drafts/' + id + '?project_id=canvas-project')
    assert.ok(res.ok(), await res.text())
    return (await res.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  const reader = page.getByRole('region', { name: '完整章节原文' })
  const top = (await reader.boundingBox()).y
  const preview = async () => {
    await button('智能划分').click()
    await button('放弃候选').waitFor({ timeout: 9000 })
    assert.equal((await reader.boundingBox()).y, top)
    await button('说明 2 条').click()
    await page.getByText('确认后生效 · 终端全程留在工位', { exact: true }).waitFor()
    await page.getByText('待采用 · 低机位跟拍', { exact: true }).waitFor()
    assert.deepEqual((await read()).shooting_notes, [])
  }
  await preview()
  await button('放弃候选').click()
  await page.getByText('还没有场次').waitFor()
  assert.deepEqual((await read()).shooting_notes, [])
  await page.reload()
  await preview()
  await button('确认划分').click()
  await button('查看场次 · 开机').waitFor()
  await page.reload()
  await button('原文与解释').click()
  const initial = await read()
  assert.deepEqual(initial.shooting_notes.map(item => [item.text, item.choice]), [
    ['终端全程留在工位', 'adopt'], ['低机位跟拍', 'review'],
  ])
  assert.deepEqual(initial.shooting_notes[0].source_note_ids, [initial.source_notes[0].id])
  await page.request.post(api + '/test/runtime-controls', { data: { inspect_budget: true } })
  const calls = async count => {
    for (let i = 0; i < 150; i++) {
      const items = (await (await page.request.get(api + '/test/runtime-controls')).json()).group_designs ?? []
      if (items.length >= count) return items.map(item => item.shooting_notes.map(note => note.text))
      await delay(100)
    }
    assert.fail('未收到分镜输入')
  }
  await button('生成本场分镜').click()
  assert.deepEqual(await calls(1), [['终端全程留在工位']])
  const { group_designs, budget_calls } = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.match(budget_calls[0], /模型请求 0\/30.*执行时间 .*\/600 秒/)
  assert.equal(group_designs[0].shooting_notes[0].continuity_fact, true)
  await button('分镜配置').click()
  await button('查看场次 · 关机').click()
  const list = page.getByRole('region', { name: '解释列表' })
  const edit = title => list.getByRole('article').filter({ has: page.getByText(title, { exact: true }) }).getByRole('button', { name: '编辑解释' })
  await edit('低机位跟拍').click()
  await button('采用解释').click()
  await button('保存共享解释').click()
  await button('确认改稿').click()
  await edit('低机位跟拍').waitFor()
  await edit('终端全程留在工位').click()
  await button('解释操作').click()
  await page.getByRole('menuitem', { name: '本场排除' }).click()
  await button('保存共享解释').click()
  await list.getByText('本场已排除').waitFor()
  await button('生成本场分镜').click()
  assert.deepEqual(await calls(2), [['终端全程留在工位'], ['低机位跟拍']])
} finally {
  await cleanup()
}
