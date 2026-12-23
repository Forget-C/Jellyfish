import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const title = '镜01｜近景｜4秒'
const sentence = '林渡不是医生。'
const raw = [title, title, sentence, '结尾？', '甲'].join('\n')
const first = { excerpt: title, category: '剧情正文', keep: ['分镜设计'] }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-gaps-', port: 15108, apiPort: 18108,
  env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { start: 10, ...first }, { start: 20, excerpt: sentence, category: '剧情正文', keep: ['故事身份'] },
    { start: 32, excerpt: '甲', category: '剧情正文', question: '角色还是编号？' },
  ] }), JELLYFISH_SOURCE_AGENT: '1' },
})
try {
  const page = await device()
  page.setDefaultTimeout(10000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await send(studio + '/chapters', {
    id: 'gaps', project_id: 'canvas-project', index: 98, title: '重复标题', raw_text: raw,
    source_classifications: [
      { id: 'auto-0-9', start: 0, end: 9, ...first },
      { id: 'duplicate', start: 0, end: 9, ...first },
      { id: 'manual', start: 22, end: 24, excerpt: '不是', category: '剧情正文', exclude: ['分镜设计'] },
    ],
  })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/重复标题 · 编辑章节/).click()
  await button('故事理解').click()
  await button('内容分类').click()
  await button('分析设置').click()
  await button('仅内容分类').click()
  await page.getByText('分类覆盖 25/29', { exact: true }).waitFor()
  await page.getByText('分类覆盖 25/29', { exact: true }).click()
  assert.equal(await button(/规则已处理/).count(), 6)
  assert.ok(await button(/可靠复用/).count() >= 1)
  await button('同类重复 1–9').click()
  const rawText = page.getByRole('textbox', { name: '章节原文', exact: true })
  assert.deepEqual(await rawText.evaluate(t => [t.selectionStart, t.selectionEnd]), [0, 9])
  assert.equal(await button('待核对 33–33').count(), 1)
  await button('未处理 29–31').click()
  assert.deepEqual(await rawText.evaluate(t => [t.selectionStart, t.selectionEnd]), [28, 31])
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(JSON.parse(controls.analysis_calls[0]).raw_text, raw)
  assert.deepEqual(controls.classification_tools, ['search_source'])
  await button('移除分类').nth(1).click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const chapter = await send(studio + '/chapters/gaps')
  assert.equal(chapter.raw_text, raw)
  assert.deepEqual(chapter.source_classifications.map(r => r.excerpt), [title, title, '林渡', '不是', '医生。', '甲'])
  assert.deepEqual(chapter.source_classifications[3].exclude, ['分镜设计'])
  assert.ok(chapter.understanding.needs_update)
} finally {
  await cleanup()
}
