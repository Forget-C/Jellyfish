import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-analysis-', port: 4917, apiPort: 8917,
  env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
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
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await page.getByRole('button', { name: /夜景 · 编辑章节/ }).click()
  }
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
} finally {
  await cleanup()
}
