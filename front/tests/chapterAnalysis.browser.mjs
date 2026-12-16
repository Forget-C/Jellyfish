import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-analysis-', port: 4917, apiPort: 8917,
  env: { CANVAS_BROWSER_ANALYSIS_GATE: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来。', category: '剧情正文', keep: ['故事身份'] },
    { excerpt: '？', category: '待定事项', question: '是否为标记？' },
  ] }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const endpoint = studio + '/chapters/analysis'
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'analysis', index: 98, project_id: 'canvas-project', title: '夜景', raw_text: '林渡走来。？',
  } })
  assert.ok(created.ok(), await created.text())
  const other = await page.request.post(studio + '/chapters', { data: {
    id: 'writing', index: 99, project_id: 'canvas-project', title: '改稿', raw_text: '林渡走来。？',
  } })
  assert.ok(other.ok(), await other.text())
  const open = async (name = /夜景 · 编辑章节/) => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await page.getByRole('button', { name }).click()
  }
  await open(/改稿 · 编辑章节/)
  await button('分析原文').click()
  await button('取消分析').waitFor()
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  await raw.fill('人工改写')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  assert.ok(await button('保存').isDisabled())
  await open(/改稿 · 编辑章节/)
  await button('取消分析').waitFor()
  assert.equal(await raw.inputValue(), '人工改写')
  assert.ok(await button('保存').isDisabled())
  await raw.focus()
  const height = (await raw.boundingBox()).height
  await writeFile(output + '/browser.ready', '')
  await button('查看旧分析').waitFor()
  assert.equal(await raw.evaluate(el => el === document.activeElement), true)
  assert.equal((await raw.boundingBox()).height, height)
  assert.equal(await raw.inputValue(), '人工改写')
  assert.ok(await button('保存').isEnabled())
  await open(/改稿 · 编辑章节/)
  await button('查看旧分析').click()
  await page.getByText('是否为标记？', { exact: true }).waitFor()
  await button('关闭旧分析').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const written = (await (await page.request.get(studio + '/chapters/writing')).json()).data
  assert.equal(written.raw_text, '人工改写')
  assert.deepEqual(written.source_classifications, [])
  assert.ok(!written.understanding?.analyzed)
  await open()
  await button('分析原文').click()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  await button('原文理解').click()
  await button('待核对').click()
  assert.equal(await page.getByRole('textbox', { name: '分类疑问' }).inputValue(), '是否为标记？')
  const history = async () => (await (await page.request.get(endpoint + '/history')).json()).data
  assert.equal((await history()).length, 1)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  assert.ok(await button('保存').isDisabled())
  assert.equal((await history()).length, 2)
  await open(/改稿 · 编辑章节/)
  await raw.fill('林渡走来。？')
  assert.ok(await button('分析原文').isEnabled())
  await button('分析原文').click()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  assert.equal((await (await page.request.get(studio + '/chapters/writing')).json()).data.raw_text, '人工改写')
  await open(/改稿 · 编辑章节/)
  await page.getByText('待核对 1', { exact: true }).waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.ok((await (await page.request.get(studio + '/chapters/writing/history')).json()).data[0].understanding.analyzed)
  await open(/新建章节/)
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  await title.fill('继续修改的稿件')
  await raw.fill('林渡走来。？')
  await button('分析原文').click()
  await button('取消分析').waitFor()
  await raw.fill('改为夜景')
  await open(/新建章节/)
  await title.fill('未创建的稿件')
  await raw.fill('林渡走来。？')
  await button('分析原文').click()
  await button('取消分析').waitFor()
  assert.ok(await button('创建并继续').isDisabled())
  await open(/新建章节/)
  await button('续写 · 继续修改的稿件').click()
  await button('查看旧分析').waitFor()
  assert.equal(await raw.inputValue(), '改为夜景')
  await open(/新建章节/)
  await button('续写 · 未创建的稿件').click()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  const creation = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await creation).json()).data
  assert.ok(chapter.understanding.analyzed)
  assert.equal(chapter.source_classifications[1].question, '是否为标记？')
} finally {
  await cleanup()
}
