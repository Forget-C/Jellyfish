import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '医生就是林渡。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reading-', port: 15143, apiPort: 18143,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [{
    unit: 1, excerpt: '医生就是林渡', name: '林渡', attributes: { kind: 'person' }, reason: '场记明示姓名',
  }] }) },
})
try {
  const page = await device()
  page.setDefaultTimeout(14000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const analyze = async (label, target = 'drafts') => {
    await button('分析设置').click()
    const accepted = page.waitForResponse(r => r.url().endsWith('/' + target + '/analysis/tasks'))
    await button(label).click()
    const response = await accepted
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.task_id
  }
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('先认人')
  await field('章节原文').fill(raw)
  const identity = await analyze('仅全文身份')
  await button('自动身份 1').waitFor()
  assert.equal((await result(identity)).status, 'succeeded')
  await send(controls, { pause_worker: true })
  const second = await analyze('仅内容分类')
  await button('取消分析').waitFor()
  await button('返回').click()
  await page.reload()
  await button(/新建章节/).click()
  await button('续写 · 先认人').click()
  await button('取消分析').waitFor()
  assert.ok(await button('创建并继续').isDisabled())
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('停止分析并创建').click()
  const response = await created
  assert.ok(response.ok(), await response.text())
  assert.equal((await result(second)).status, 'cancelled')
  const chapter = await send(studio + '/chapters/' + (await response.json()).data.id)
  assert.equal(chapter.understanding?.identity_reading?.identities[0].name, '林渡')
  assert.equal((await send(controls)).analysis_calls.length, 1)
  const original = await send(studio + '/chapters', {
    id: 'formal', index: 97, project_id: 'canvas-project', title: '正式稿', raw_text: raw,
  })
  const path = studio + '/chapters/' + original.id
  const edit = async () => {
    await page.goto(url)
    await button(/正式稿 · 编辑章节/).click()
    await field('章节原文').waitFor()
  }
  await edit()
  const formal = await analyze('仅全文身份', original.id)
  await button('取消分析').waitFor()
  await field('章节原文').fill(raw + '灯亮了。')
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await field('章节原文').waitFor({ state: 'hidden' })
  await edit()
  await button('取消分析').waitFor()
  assert.equal((await result(formal)).status, 'queued')
  assert.equal(await field('章节原文').inputValue(), raw)
  await field('章节原文').fill(raw + '又下雨了。')
  assert.ok(await button('保存').isDisabled())
  await field('章节原文').focus()
  await send(controls, { pause_worker: false })
  await button('查看旧分析').waitFor()
  assert.ok(await field('章节原文').evaluate(el => document.activeElement === el))
  assert.equal((await result(formal)).status, 'succeeded')
  await button('查看旧分析').click()
  await page.getByRole('dialog', { name: '依据已变化，旧分析仅供查看' }).getByText(/林渡.*场记明示姓名/).waitFor()
  await button('关闭旧分析').click()
  const current = await send(path)
  assert.equal(current.raw_text, raw)
  assert.equal(current.understanding.identity_reading.identities[0].name, '林渡')
  assert.ok(current.understanding_unsaved)
  assert.ok(!(await send(path + '/history'))[0].understanding?.identity_reading)
  assert.equal((await send(path + '/history')).length, 1)
  await send(controls, { pause_worker: true })
  const unsaved = await analyze('更新全文身份')
  await button('取消分析').waitFor()
  await field('章节原文').selectText()
  await button('选段添加解释').click()
  await field('解释1内容').fill('全篇在夜间')
  await button('确认此解释').click()
  await button(/已确认.*全篇在夜间/).waitFor()
  await edit()
  await button('取消分析').waitFor()
  assert.ok(await button('保存').isDisabled())
  assert.equal(await field('章节原文').inputValue(), raw + '又下雨了。')
  await send(controls, { pause_worker: false })
  await button('查看旧分析').waitFor()
  assert.equal((await result(unsaved)).status, 'succeeded')
  await button(/已确认.*全篇在夜间/).waitFor()
  assert.equal(((await send(path)).source_explanations ?? []).length, 0)
  assert.equal((await send(path + '/history')).length, 1)
  assert.equal((await send(controls)).analysis_calls.length, 3)
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await field('章节原文').waitFor({ state: 'hidden' })
  await edit()
  await send(controls, { pause_worker: true })
  const rerun = await analyze('仅内容分类', original.id)
  await button('取消分析').click()
  await button('取消分析').waitFor({ state: 'hidden' })
  assert.equal((await result(rerun)).status, 'cancelled')
  assert.equal((await send(controls)).analysis_calls.length, 3)
} finally {
  await cleanup()
}
