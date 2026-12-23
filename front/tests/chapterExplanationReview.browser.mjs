import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '夜深。门开了。天亮。'
const moved = '雨停。' + source
const version = text => createHash('sha256').update(text).digest('hex')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'review-explanations-', port: 16117, apiPort: 17117,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues: [{
      target: 'explanation', explanation_id: 'door', issue_type: 'explanation_scope',
      classification: 'ambiguity', description: '请核对开门者', suggestion: '核实原意',
    }] },
  }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const basis = { source_version: version(source), policy_version: 2 }
  const chapter = await send(studio + '/chapters', {
    id: 'review', project_id: 'canvas-project', index: 9, title: '雨夜', raw_text: source,
    source_explanations: [
      { ...basis, id: 'door', excerpt: '门开了。', start: 3, end: 7, text: '开门者是姐姐' },
      { ...basis, id: 'view', text: '弟弟的回忆' },
    ],
  })
  const endpoint = studio + '/chapters/' + chapter.id
  const open = async text => {
    await page.goto(url)
    await button(/雨夜 · 编辑章节/).click()
    assert.equal(await raw.inputValue(), text)
  }
  const save = async text => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/chapters/' + chapter.id) && r.request().method() === 'PATCH')
    await button('保存').click()
    const result = (await (await receipt).json()).data
    const current = await send(endpoint)
    assert.equal(current.raw_text, text)
    assert.deepEqual(result.source_explanations, current.source_explanations)
    return current.source_explanations
  }
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const close = () => report.getByRole('button', { name: '关闭', exact: true }).last().click()
  const check = async (text, adopted, pending) => {
    // 重开后会保留上次报告。先进入报告并确认重查，再核对新任务的回执。
    const trigger = button(/^(原文一致性检查|检查结果)$/)
    await trigger.waitFor()
    const recheck = await button('检查结果').isVisible()
    if (recheck) {
      await button('检查结果').click()
      await report.getByRole('button', { name: '重新检查', exact: true }).click()
    }
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/text/consistency-check/tasks') && r.request().method() === 'POST'),
      recheck ? page.locator('.ant-popconfirm').getByRole('button', { name: '重新检查' }).click()
        : button('原文一致性检查').click(),
    ])
    const { data } = await response.json()
    assert.equal(response.request().postDataJSON().script_text, text)
    if (recheck) await report.getByRole('button', { name: '重新检查', exact: true }).waitFor()
    else await button('检查结果').click()
    await report.getByText('请核对开门者').waitFor({ timeout: 15000 })
    const task = await send(api + '/api/v1/film/tasks/' + data.task_id + '/result')
    assert.equal(task.result.source_version, version(text))
    assert.equal(task.result.issues[0].explanation_id, 'door')
    const prompt = (await send(controls)).source_calls.at(-1)
    assert.ok(prompt.includes(text))
    assert.deepEqual(JSON.parse(prompt.split('## 补充解释（含待复核条目）\n')[1].split('\n')[0]), {
      adopted, review_only: pending,
    })
  }
  await open(source)
  await check(source, chapter.source_explanations, [])
  await close()
  await raw.fill(moved)
  const [door, view] = await save(moved)
  assert.equal(door.start, 6)
  assert.equal(door.source_version, version(moved))
  assert.ok(!door.policy_version)
  assert.equal(view.source_version, version(source))
  await open(moved)
  await check(moved, [], [door, view])
  await report.getByText('未采用的解释，仅供检查').waitFor({ timeout: 3000 })
  await report.getByRole('listitem').filter({ hasText: /^弟弟的回忆$/ }).waitFor()
  await close()
  assert.ok(await button('已查看，全部确认').isDisabled())
  await button(/含义待核对.*开门者/).click()
  assert.ok(await button('已查看，全部确认').isDisabled())
  await button(/待复核.*弟弟/).click()
  await button('已查看，全部确认').click()
  const batch = await save(moved)
  assert.ok(batch.every(item => item.policy_version === 2 && item.source_version === version(moved)))
  await open(moved)
  await check(moved, batch, [])
  assert.deepEqual((await send(endpoint)).source_explanations, batch)
  await button('确认越界，退出采用').click()
  await close()
  const withdrawn = await save(moved)
  assert.equal(withdrawn[0].text, '开门者是姐姐')
  assert.ok(!withdrawn[0].policy_version)
  assert.deepEqual(withdrawn[1], batch[1])
  await open(moved)
  const deleted = '雨停。夜深。天亮。'
  await raw.fill(deleted)
  await button('编辑解释 2').click()
  await button('确认此解释').click()
  const [missing, confirmed] = await save(deleted)
  assert.equal(missing.excerpt, '门开了。')
  assert.equal(confirmed.source_version, version(deleted))
  assert.equal(confirmed.policy_version, 2)
  await open(deleted)
  await check(deleted, [confirmed], [missing])
  await close()
  await raw.fill('门开了。门开了。')
  await button(/待定位.*开门者/).waitFor()
  await button('编辑解释 1').click()
  assert.ok(await button('确认此解释').isDisabled())
  await button('转为全章背景').click()
  await button('确认此解释').click()
  assert.equal((await save('门开了。门开了。'))[0].excerpt, '')
} finally {
  await cleanup()
}
