import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'

const raw = '林渡递出眼镜。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-access-', port: 31604, apiPort: 32604,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_ANALYSIS: '{}',
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }) },
})
try {
  let page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const calls = async () => ((await send(controls)).analysis_calls ?? []).map(JSON.parse)
  const project = await send(studio + '/projects', { id: 'access', name: '准入', style: '真人都市' })
  const url = origin + '/projects/' + project.id + '?tab=chapters'
  const search = async () => {
    const found = await send(studio + '/projects/' + project.id + '/story-identities/search',
      { queries: [{ name: '林渡' }] })
    assert.equal(found.empty, true)
  }
  const tools = enabled => send(api + '/api/v1/llm/models/canvas-runtime-text',
    { capability_profile: { tool_calling: enabled } }, 'PATCH')
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const open = async () => {
    await page.goto(url)
    await button(/交接 · 编辑章节/).click()
  }
  const restricted = async () => {
    await page.getByText('默认文本模型需支持文本输入输出、工具调用和工具结果回传', { exact: true }).first().waitFor()
    assert.ok(await button('分析原文').isDisabled())
  }
  const save = async () => {
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
  }
  await tools(false)
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('交接')
  await field('章节原文').fill('林渡。')
  await restricted()
  const id = await createChapter(page, false)
  const path = studio + '/chapters/' + id
  await open()
  await restricted()
  await field('章节原文').fill(raw)
  await page.getByText(/已暂存到本浏览器/).waitFor()
  assert.equal((await send(path)).raw_text, '林渡。')
  await save()
  assert.equal((await send(path)).raw_text, raw)
  await search()
  assert.deepEqual(await calls(), [])

  await tools(true)
  await open()
  await button('故事理解').click()
  await button('内容分类').click()
  await button('分析设置').click()
  assert.deepEqual(await calls(), [])
  const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
  await button('仅内容分类').click()
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  assert.equal(response.request().postDataJSON().scope, 'classification')
  await field('分类疑问').waitFor()
  const received = await calls()
  assert.equal(received.length, 1)
  assert.equal(received[0].raw_text, raw)
  await save()
  assert.equal((await send(path)).source_classifications[0].category, '剧情正文')
  await tools(false)
  await open()
  await button('分析设置').click()
  assert.ok(await button('仅内容分类').isDisabled())
  await button('分析设置').click()
  await button('故事理解').click()
  await button('内容分类').click()
  await button('第 1–' + raw.length + ' 字').click()
  assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [0, raw.length])
  await field('分类疑问').fill('交给谁？')
  await save()
  await button('版本历史').click()
  const oldest = (await send(path + '/history')).at(-1)
  await button(new RegExp('比较记录 #' + oldest.id + ' ·')).click()
  assert.equal(await field('记录 · 章节原文').inputValue(), '林渡。')
  assert.equal(await field('记录 · 章节原文').isEditable(), false)
  await button('整条恢复到草稿').click()
  await page.locator('.chapter-editor-history').waitFor({ state: 'hidden' })
  assert.equal(await field('章节原文').inputValue(), '林渡。')
  assert.equal((await send(path)).raw_text, raw)
  await page.context().close()
  page = await device()
  track(page)
  await open()
  await button('故事理解').click()
  await button('内容分类').click()
  assert.equal(await field('分类疑问').inputValue(), '交给谁？')
  assert.equal((await send(path)).source_classifications[0].question, '交给谁？')
  await search()
  assert.deepEqual(await calls(), received)
  console.log(id, received.length)
} finally {
  await cleanup()
}
