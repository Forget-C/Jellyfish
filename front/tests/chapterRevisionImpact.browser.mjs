import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '医生戴面具。雨停了。'
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-impact-', port: 16115, apiPort: 17115,
  env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '医生戴面具。', category: '剧情正文', features: [
      { anchor: '提及', quote: '医生', kind: '外观', detail: '戴面具', purpose: '辨认',
        layer: '现实', story_time: '今天', duration: '阶段性' }] },
    { excerpt: '雨停了。', category: '剧情正文', events: [
      { action: '雨停', story_time: '今天', layer: '现实', nature: '实际发生', audience: '雨停', participants: [] }] },
  ] }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const path = studio + '/chapters/impact'
  await send(studio + '/chapters', { id: 'impact', index: 99, project_id: 'canvas-project', title: '局部', raw_text: source })
  const { task_id } = await send(path + '/analysis/tasks', { request_id: 'impact' })
  const status = studio.replace('/studio', '/film/tasks/') + task_id + '/status'
  for (let i = 0; i < 100; i++) {
    const task = await send(status)
    if (task.status === 'succeeded') break
    assert.ok(task.status !== 'failed' && i < 99, JSON.stringify(task))
    await page.waitForTimeout(200)
  }
  const saved = await send(path)
  await send(path + '/canvases?project_id=canvas-project&request_id=' + crypto.randomUUID(), undefined, 'POST')
  let tasks = 0
  page.on('request', r => { if (r.url().endsWith('/analysis/tasks')) tasks++ })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /局部 · 编辑章节/ }).click()
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  await title.fill('保留标题')
  const preview = page.waitForResponse(r => r.url().endsWith('/identity-preview'))
  await raw.fill('医生戴面具。雨没停。')
  const reading = (await (await preview).json()).data.understanding
  assert.ok(reading.events[0].needs_review)
  assert.deepEqual(reading.features, saved.understanding.features)
  const impact = page.locator('summary').filter({ hasText: '改稿影响' })
  await impact.waitFor()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const warning = page.getByText(/修改章节原文不会更新本章已有的 1 张画布/)
  await warning.waitFor()
  await page.getByRole('button', { name: '继续编辑', exact: true }).click()
  await raw.press('ControlOrMeta+z')
  assert.equal(await raw.inputValue(), source)
  await impact.waitFor({ state: 'hidden' })
  assert.equal(await title.inputValue(), '保留标题')
  const savedTitle = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/impact'))
  await page.getByRole('button', { name: '保存', exact: true }).click()
  assert.ok((await savedTitle).ok())
  const current = await send(path)
  assert.equal(current.title, '保留标题')
  assert.deepEqual(current.understanding, saved.understanding)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /保留标题 · 编辑章节/ }).click()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('故事理解').click()
  await button('内容分类').click()
  const change = async () => {
    await page.getByRole('checkbox', { name: '选择分类' }).first().check()
    await page.getByLabel('批量更改类别').click()
    await page.getByText('拍摄要求', { exact: true }).last().click()
    await button('提交批量调整').click()
  }
  const undo = button('撤销批量分类')
  const question = page.getByRole('textbox', { name: '分类疑问' }).first()
  await change()
  await undo.click()
  await undo.waitFor({ state: 'hidden' })
  await change()
  await question.fill('手改保留')
  await undo.click()
  await page.getByText(/已保留当前分类/).waitFor()
  assert.equal(await question.inputValue(), '手改保留')
  await button('编辑原文').click()
  await raw.focus()
  await raw.evaluate(f => f.setSelectionRange(0, 2))
  await button('选段添加解释').click()
  await page.getByRole('textbox', { name: '解释1内容' }).fill('夜班医生')
  await button('确认此解释').click()
  await raw.fill('雨停了。')
  await raw.fill(source)
  await button(/已确认.*夜班医生/).waitFor()
  await button('故事理解').click()
  await button('内容分类').click()
  assert.equal(await question.inputValue(), '手改保留')
  await undo.waitFor()
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await page.reload()
  await raw.waitFor()
  await button('内容分类').click()
  assert.equal(await question.inputValue(), '手改保留')
  assert.equal(await undo.count(), 0)
  await button('编辑原文').click()
  await button(/已确认.*夜班医生/).waitFor()
  const edited = await send(path, { source_explanations: [
    { id: 'note', text: '只改解释', source_version: '' },
  ] }, 'PATCH')
  assert.equal(edited.raw_text, source)
  for (const key of ['features', 'events', 'classifications']) {
    const spans = rows => rows.map(({ start, end, excerpt }) => [start, end, excerpt])
    assert.deepEqual(spans(edited.understanding[key]), spans(saved.understanding[key]))
  }
  assert.equal(tasks, 0)
} finally {
  await cleanup()
}
