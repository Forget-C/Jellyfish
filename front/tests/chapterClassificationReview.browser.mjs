import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-classification-review-', port: 15106, apiPort: 18106,
})
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const { send } = storyboardRequests(page)
  const text = '黑衣人是林渡'
  const path = studio + '/chapters/review'
  const chapter = await send(studio + '/chapters', {
    id: 'review', index: 3, project_id: 'canvas-project', title: '核对', raw_text: [text, text, text].join('\n'),
    source_classifications: [0, 7, 14].map(start => ({
      id: 'choice-' + start, start, end: start + 6, excerpt: text, category: '剧情正文',
      keep: start === 7 ? ['分镜设计'] : ['故事身份'],
    })),
  })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const check = page.getByRole('checkbox', { name: '选择分类' })
  const preview = page.getByRole('group', { name: '批量核对' })
  const exclude = async () => {
    await page.getByLabel('批量排除用途').click()
    await page.locator('.ant-select-dropdown:visible').getByText('分镜设计', { exact: true }).last().click()
    await preview.getByText('将调整 1 项').waitFor()
    assert.deepEqual(await preview.getByRole('blockquote').allTextContents(), [text, text])
    await preview.getByText(/已有相反用途/).waitFor()
  }
  const posts = []
  page.on('request', req => {
    if (req.url().includes('/api/') && req.method() === 'POST') posts.push(req.url())
  })
  await page.goto(url)
  await button(/核对 · 编辑章节/).click()
  await button('故事理解').click()
  await button('内容分类').click()
  await check.first().check()
  await check.nth(1).check()
  await exclude()
  await button('取消预览').click()
  await button('待核对').click()
  await button('内容分类').click()
  assert.ok(await button('保存').isDisabled())
  await exclude()
  await check.last().check()
  assert.equal(await button('提交批量调整').count(), 0)
  await check.last().uncheck()
  await exclude()
  await button('提交批量调整').click()
  const question = page.getByRole('textbox', { name: '分类疑问' }).last()
  await question.fill('保留手改')
  const undo = button('撤销批量分类')
  await undo.click()
  await undo.waitFor({ state: 'hidden', timeout: 2000 })
  assert.equal(await question.inputValue(), '保留手改')
  await check.first().check()
  await check.nth(1).check()
  await exclude()
  await button('提交批量调整').click()
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await page.reload()
  await button('内容分类').click()
  assert.equal(await question.inputValue(), '保留手改')
  assert.equal(await undo.count(), 0)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const expected = chapter.source_classifications.map(row => row.start === 14 ? { ...row, question: '保留手改' } : row.start ? row : { ...row, exclude: ['分镜设计'] })
  assert.deepEqual((await send(path)).source_classifications, expected)
  assert.equal(await button('撤销批量分类').count(), 0)
  const [record] = await send(path + '/history')
  assert.deepEqual(record.understanding.classifications, expected)
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + record.id + ' ·')).click()
  assert.match(await page.getByRole('textbox', { name: '记录 · 选段分类' }).inputValue(), /分镜设计/)
  await page.goto(url)
  await button(/核对 · 编辑章节/).click()
  await button('故事理解').click()
  await button('内容分类').click()
  await check.first().check()
  await page.getByLabel('批量保留用途').click()
  await page.locator('.ant-select-dropdown:visible').getByText('连续性', { exact: true }).last().click()
  await preview.getByText('将调整 1 项').waitFor()
  const raw = page.getByRole('textbox', { name: '章节原文' })
  await raw.fill('原文变更了。\n' + text + '\n' + text)
  assert.equal(await button('提交批量调整').count(), 0)
  await page.getByLabel('批量更改类别').click()
  await page.locator('.ant-select-dropdown:visible').getByText('拍摄要求', { exact: true }).last().click()
  await preview.getByText(/原文已变，无法调整/).waitFor()
  assert.ok(await button('提交批量调整').isDisabled())
  await raw.fill(chapter.raw_text)
  await page.getByLabel('批量保留用途').click()
  await page.locator('.ant-select-dropdown:visible').getByText('连续性', { exact: true }).last().click()
  await preview.getByText('将调整 1 项').waitFor()
  const other = await context.newPage()
  await other.goto(url)
  await other.getByRole('button', { name: /核对 · 编辑章节/ }).click()
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  assert.equal(await button('提交批量调整').count(), 0)
  assert.deepEqual((await send(path)).source_classifications, expected)
  assert.deepEqual(posts.filter(url => !url.endsWith('/chapters/review/identity-preview')), [])
} finally {
  await cleanup()
}
