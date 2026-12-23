import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-classifications-', port: 4988, apiPort: 8988, env: {
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [{ excerpt: '甲', category: '剧情正文' }] }),
  },
})
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 840 } })
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  page.setDefaultTimeout(5000)
  page.setDefaultNavigationTimeout(30000)
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const text = '🌙黑衣人是林渡，不可露脸。\n' + '雪落。\n'.repeat(100)
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('雪夜')
  await raw.fill(text)
  await raw.evaluate(field => field.setSelectionRange(2, 8))
  await button('故事理解').click()
  await button('内容分类').click()
  await button('分类所选原文').click()
  await page.getByRole('textbox', { name: '分类疑问' }).fill('谁不能露脸？')
  await button('分类所选原文').click()
  const select = page.getByRole('checkbox', { name: '选择分类' })
  await select.first().check()
  await select.last().check()
  await page.getByLabel('批量更改类别').click()
  await page.getByText('拍摄要求', { exact: true }).last().click()
  await button('提交批量调整').click()
  assert.equal(await page.getByRole('complementary', { name: '理解结果' }).getByText('拍摄要求', { exact: true }).count(), 2)
  await button('撤销批量分类').click()
  assert.equal(await page.getByText('待定事项', { exact: true }).count(), 2)
  await button('移除分类').last().click()
  await button('原文').click()
  assert.equal(await raw.inputValue(), text)
  assert.deepEqual(await raw.evaluate(field => [field.selectionStart, field.selectionEnd]), [2, 8])
  await button('结果').click()
  assert.equal(await page.getByRole('textbox', { name: '分类疑问' }).inputValue(), '谁不能露脸？')
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const { data } = await (await created).json()
  assert.equal(data.source_classifications[0].excerpt, '黑衣人是林渡')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(url)
  await page.getByRole('button', { name: /雪夜 · 编辑章节/ }).click()
  await button('故事理解').click()
  const marks = page.getByRole('checkbox', { name: '显示分类标记' })
  assert.equal(await marks.isChecked(), false)
  await marks.check()
  assert.equal(await page.getByRole('mark', { includeHidden: true }).textContent(), '黑衣人是林渡')
  await marks.uncheck()
  await button('待核对').click()
  assert.equal(await page.getByRole('textbox', { name: '分类疑问' }).inputValue(), '谁不能露脸？')
  assert.ok(await button('保存').isDisabled())
  await button('内容分类').click()
  await page.getByLabel('内容类别').click()
  await page.getByText('拍摄要求', { exact: true }).last().click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = await page.request.get(studio + '/chapters/' + data.id)
  const chapter = (await saved.json()).data
  assert.equal(chapter.raw_text, text)
  assert.equal(chapter.source_classifications[0].category, '拍摄要求')
  await raw.fill('新稿。')
  const relocation = page.waitForResponse(r => r.request().method() === 'PATCH')
  await button('保存').click()
  const moved = await (await relocation).json()
  assert.equal(moved.data.source_classifications[0].needs_review, true)
  await page.getByText('章节已保存').last().waitFor()
  await page.waitForTimeout(200)
  assert.ok(await button('保存').isDisabled())
  const endpoint = studio + '/chapters/auto'
  const initial = await page.request.post(studio + '/chapters', { data: {
    id: 'auto', project_id: 'canvas-project', title: '两次保存', index: 3, raw_text: '甲乙',
    source_classifications: ['甲', '乙'].map((excerpt, start) => ({
      id: 'auto-' + start, start, end: start + 1, excerpt, category: '待定事项', question: '待定',
    })),
  } })
  assert.ok(initial.ok(), await initial.text())
  await page.goto(url)
  await page.getByRole('button', { name: /两次保存 · 编辑章节/ }).click()
  await button('故事理解').click()
  await button('内容分类').click()
  const gate = Promise.withResolvers()
  const received = Promise.withResolvers()
  await page.route('**/chapters/auto', async route => {
    const response = await route.fetch()
    received.resolve()
    await gate.promise
    await route.fulfill({ response })
  }, { times: 1 })
  const questions = page.getByRole('textbox', { name: '分类疑问' })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  await questions.first().fill('人工判断0')
  for (const i of [0, 1]) {
    if (i === 1) {
      assert.equal(await title.inputValue(), '提交期间继续修改标题')
      await questions.last().fill('人工判断1')
    }
    const result = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/auto'))
    await button('保存').click()
    if (i === 0) {
      await received.promise
      try { await title.fill('提交期间继续修改标题') } finally { gate.resolve() }
    }
    assert.ok((await result).ok())
    const current = (await (await page.request.get(endpoint)).json()).data
    assert.equal(current.source_classifications[0].id, 'manual-auto-0')
  }
  const savedPair = (await (await page.request.get(endpoint)).json()).data
  assert.equal(savedPair.title, '提交期间继续修改标题')
  const analysis = await page.request.post(endpoint + '/analysis/tasks', { data: {
    request_id: crypto.randomUUID(), scope: 'selection', spans: [{ start: 0, end: 1 }],
    basis_version: savedPair.basis_version,
  } })
  assert.ok(analysis.ok(), await analysis.text())
  const task = (await analysis.json()).data.task_id
  for (let i = 0; i < 100; i++) {
    const status = await page.request.get(studio.replace('/studio', '/film/tasks/') + task + '/status')
    const result = (await status.json()).data
    if (result.status === 'succeeded') break
    assert.ok(i < 99 && result.status !== 'failed', JSON.stringify(result))
    await page.waitForTimeout(100)
  }
  const after = (await (await page.request.get(endpoint)).json()).data
  assert.equal(after.source_classifications.find(row => row.id === 'manual-auto-0').question, '人工判断0')
} finally {
  await cleanup()
}
