import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const shot = [
  { excerpt: '镜01', category: '剧本结构', marker: '镜号' },
  { excerpt: '｜建议近景', category: '拍摄要求', marker: '明示拍法' },
  { excerpt: '｜4秒', category: '拍摄要求', marker: '时长估算' },
]
const rows = [
  { excerpt: '第1页', category: '文档信息' },
  ...shot, { excerpt: '镜05', category: '剧本结构', marker: '镜号' }, ...shot,
  { excerpt: '上集回顾：医生离开。', category: '连续性说明', scope: '医生 · 上集' },
  { excerpt: '他计划等三秒，假如梦里听说她没走呢？', category: '剧情正文', scope: '计划、假设、梦境、转述、否定' },
  { excerpt: '医生：“镜01？”', category: '剧情正文' },
  { excerpt: '结尾待补。', category: '待定事项', scope: '本章结尾' },
  { excerpt: '下集才揭面。', category: '跨集说明', scope: '下集医生' },
  { excerpt: '场记：镜01医生戴帽。', category: '连续性说明', scope: '镜01医生' },
  { excerpt: '黑衣人是医生，此时不能露脸。', category: '拍摄要求', marker: '拍摄约束', keep: ['分镜设计', '故事身份'] },
  { excerpt: '甲？', category: '剧情正文', question: '甲是对白还是人名？' },
]
const raw = rows.map(r => r.excerpt).join('\n').replaceAll('\n｜', '｜')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-classify-', port: 15107, apiPort: 18107,
  env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: rows }), JELLYFISH_SOURCE_AGENT: '1' },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const path = studio + '/chapters/classify'
  const source_version = createHash('sha256').update(raw).digest('hex')
  await send(studio + '/chapters', {
    id: 'classify', project_id: 'canvas-project', index: 98, title: '混合原稿', raw_text: raw,
    source_explanations: [{ id: 'note', text: '帽子属于旧服装。', source_version, policy_version: 2 }],
    source_classifications: [{ id: 'header', start: 0, end: 3, excerpt: '第1页', category: '文档信息', exclude: ['故事身份'] }],
  })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(url)
    await button(/混合原稿 · 编辑章节/).click()
    await button('故事理解').click()
    await button('内容分类').click()
  }
  await open()
  await button('分析设置').click()
  const accepted = page.waitForResponse(r => r.url().endsWith('/classify/analysis/tasks'))
  await button('仅内容分类').click({ timeout: 3000 })
  const task = (await (await accepted).json()).data.task_id
  await page.getByText('待核对 1', { exact: true }).waitFor()
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/status')).status, 'succeeded')
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 1)
  assert.deepEqual(controls.classification_tools, ['search_source'])
  assert.doesNotMatch(controls.classification_prompt, /events|mentions|references/)
  const actual = JSON.parse(controls.analysis_calls[0])
  assert.equal(actual.raw_text, raw)
  assert.deepEqual(actual.structure.map(r => r.marker), ['镜01', '镜05', '镜01'])
  assert.equal(actual.explanations[0].text, '帽子属于旧服装。')
  assert.deepEqual(actual.classifications[0].exclude, ['故事身份'])
  assert.ok(!actual.identities && !actual.events)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const chapter = await send(path)
  assert.equal(chapter.raw_text, raw)
  assert.deepEqual(chapter.source_identities, [])
  assert.ok(!chapter.understanding.events?.length)
  assert.equal(chapter.source_classifications.length, rows.length)
  for (const [index, row] of chapter.source_classifications.entries()) {
    assert.equal(raw.slice(row.start, row.end), row.excerpt)
    for (const [key, value] of Object.entries(rows[index])) assert.deepEqual(row[key], value)
  }
  await open()
  const questions = page.getByRole('textbox', { name: '分类疑问' })
  assert.equal(await questions.last().inputValue(), '甲是对白还是人名？')
  const start = raw.lastIndexOf('镜01｜')
  await button('第 ' + (start + 1) + '–' + (start + 3) + ' 字').click()
  const text = page.getByRole('textbox', { name: '章节原文', exact: true })
  assert.deepEqual(await text.evaluate(t => [t.selectionStart, t.selectionEnd]), [start, start + 3])
} finally {
  await cleanup()
}
