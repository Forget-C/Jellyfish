import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-division-clues-', port: 5517, apiPort: 9517, env: { CANVAS_TEST_CONTEXT: '1' },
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
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  await page.request.post(api + '/test/runtime-controls', { data: { inspect_budget: true } })
  await button('智能划分').click()
  await button('放弃候选').waitFor()
  assert.match((await calls()).budget_calls[0], /模型请求 0\/6.*执行时间 .*\/180 秒/)
  await button('确认划分').click()
  await button('批量提取对象').click()
  await button('提取所选（2 场）').click()
  const check = async count => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const { clue_calls, clue_inputs } = await calls()
      assert.equal(clue_calls?.length ?? 0, 0)
      if (clue_inputs?.length === count) {
        for (const item of clue_inputs) {
          assert.match(item.chapter_clues[0].summary, /同一台终端/)
          assert.equal(item.chapter_clues[0].evidence[0].scene_id, item.sequence_id)
          assert.ok(item.script_text.includes(item.chapter_clues[0].evidence[0].excerpt))
        }
        return
      }
      await delay(150)
    }
    assert.fail('未收到逐场提取请求')
  }
  await check(2)
  await button('重新提取').waitFor()
  const sceneUrl = page.url()
  await button('全场对象管理').click()
  await button('最近整理报告').click({ timeout: 12000 })
  const report = page.getByRole('region', { name: '最近整理报告' })
  await report.getByText('部分完成', { exact: true }).waitFor({ timeout: 4000 })
  assert.equal(await report.getByRole('article').getByText('未完成判断', { exact: true }).count(), 2)
  assert.equal(await report.getByText(/未核对线索.*同一台终端/).count(), 2)
  assert.ok((await calls()).organization_calls[0].scene_context.every(item => item.clues.length === 1))
  await report.getByRole('button', { name: '查看对象' }).first().click()
  await button('返回整理报告').click({ timeout: 3000 })
  await report.getByText('部分完成', { exact: true }).waitFor()
  await page.goto(sceneUrl)
  await button('重新提取').click()
  await check(3)
  const extraction = (await calls()).budget_calls.filter(call => call.includes('模型请求 0/5'))
  assert.equal(extraction.length, 3)
  for (const call of extraction) assert.match(call, /执行时间 .*\/120 秒/)
  assert.equal((await read()).scenes.length, 2)
} finally {
  await cleanup()
}
