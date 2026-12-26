import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-shooting-strategy-', port: 4946, apiPort: 8946,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultNavigationTimeout(60000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const count = async () => (await (await page.request.get(api + '/test/runtime-controls')).json()).model_invocations
  const before = await count()
  const first = '甲组。 镜03 时长 13 秒，固定机位。🌙雨落。\n镜01 固定机位。门开。'
  const second = '场02 风停。'
  const note = '场记：杯仍在手'
  const raw_text = [first, second, note].join('\n')
  const source_classifications = ['甲组。', '镜03', '镜01', '场02', note].map((excerpt, i) => {
    const start = Array.from(raw_text.slice(0, raw_text.indexOf(excerpt))).length
    return { id: 'label' + i, start, end: start + excerpt.length, excerpt, ...(excerpt === note
      ? { category: '连续性说明' }
      : { category: '剧本结构', marker: excerpt.startsWith('镜') ? '镜号' : '场号' }) }
  })
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'original', project_id: 'canvas-project', title: '雨夜', index: 1, raw_text, source_classifications },
  })
  assert.ok(response.ok(), await response.text())
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await restoreDivision(page, studio, 'original', { parts: [first, second], notes: [['continuity', note]] })
  await page.getByText('2 场 · 全部覆盖').waitFor({ timeout: 4000 })
  await button('说明 1 条').waitFor()
  await button('场次 1 操作').click()
  await page.getByRole('menuitem', { name: '编辑场次名称' }).click()
  await page.getByLabel('场次名称', { exact: true }).fill('开场')
  await button('确认划分').click()
  await button('查看场次 · 开场').waitFor()
  const strategy = async n => {
    await button('场次 ' + n + ' 操作').click()
    await page.getByRole('menuitem', { name: '拍摄策略' }).click({ timeout: 3000 })
  }
  await strategy(1)
  await page.getByLabel('沿用原稿').check()
  await page.getByRole('dialog').getByText('镜03 时长 13 秒，固定机位。🌙雨落。').waitFor()
  await page.getByRole('dialog').getByText('镜01 固定机位。门开。').waitFor()
  await button('保存策略').click()
  await button('保存策略').waitFor({ state: 'hidden' })
  await page.reload()
  await strategy(1)
  assert.ok(await page.getByLabel('沿用原稿').isChecked())
  await page.getByRole('dialog', { name: /拍摄策略/ }).getByRole('button', { name: /取.*消/ }).click()
  await button('保存策略').waitFor({ state: 'hidden' })
  await page.getByRole('menuitem', { name: '拍摄策略' }).waitFor({ state: 'hidden' })
  await strategy(2)
  assert.ok(await page.getByLabel('重新设计').isChecked())
  assert.ok(await page.getByLabel('沿用原稿').isDisabled())
  assert.equal(await count(), before)
  await page.getByRole('dialog', { name: /拍摄策略/ }).getByRole('button', { name: /取.*消/ }).click()
  const path = studio + '/chapters/original/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  const query = '?project_id=canvas-project'
  const draft = await send(path + query)
  assert.deepEqual(draft.scenes.map(scene => scene.shooting_strategy), ['original', 'redesign'])
  await assert.rejects(send(path + query, {
    revision: draft.revision, stage: 'configure', source_version: draft.source_version,
    scenes: draft.scenes.map(scene => ({ ...scene, shooting_strategy: 'original' })),
  }, 'PUT'), /422/)
  await send(path + '/context' + query, {
    revision: draft.revision, scene_id: draft.scenes[0].id, note: '第1镜推镜。第2镜禁止跟拍。',
  }, 'PUT')
  await page.reload()
  await send(controls, { group_shots: { [first]: [
    { id: 'rain', excerpt: '镜03 时长 13 秒，固定机位。🌙雨落。', estimated_seconds: 5,
      beat: { state: 'proposal', text: '镜头向前推镜' } },
    { id: 'door', excerpt: '镜01 固定机位。门开。', estimated_seconds: 3 },
  ] } })
  await button('查看场次 · 开场').click()
  await button('生成本场分镜').click()
  let run
  for (let i = 0; i < 60; i++) {
    run = (await send(path + query)).runs[0]
    if (run?.review_status === 'pending' || run?.review_status === 'passed' || run?.error) break
    await page.waitForTimeout(200)
  }
  assert.equal(run?.review_status, 'pending', run?.error)
  assert.deepEqual(run.issues.map(issue => issue.shot_ids), [['rain']])
  assert.match(run.issues[0].requirements, /固定机位.*推镜/)
  await button('确认本场警告').click()
  assert.deepEqual(run.shots, ['镜03 时长 13 秒，固定机位。🌙雨落。', '镜01 固定机位。门开。'])
  assert.deepEqual((await send(controls)).group_designs[0].original_shots, run.shots)
  assert.equal(run.shot_timings[0].estimated_seconds, 13)
  assert.deepEqual(run.shot_supplements, [['镜头向前推镜'], []])
  const shot = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: '镜03' }) }).last()
  await shot.locator('summary').first().click()
  await shot.getByText('模型补充 · 镜头向前推镜').waitFor({ timeout: 2500 })
  assert.equal(await button('拆镜').count(), 0)
  await assert.rejects(send(path + '/revise' + query, {
    revision: (await send(path + query)).revision, task_id: run.task_id, action: 'merge', number: 1,
  }), /422.*重新设计/)
  await shot.getByRole('textbox').fill('雨落在窗沿')
  await button('保存镜头描述').click()
  const manual = page.getByText('人工修改 · 雨落在窗沿', { exact: true })
  await manual.waitFor({ state: 'attached' })
  if (!await manual.isVisible()) await shot.locator('summary').first().click()
  await page.getByText('实际采用 · 雨落在窗沿', { exact: true }).waitFor()
} finally {
  await cleanup()
}
