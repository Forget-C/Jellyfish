import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-analysis-', port: 19247, apiPort: 18247,
  env: { CANVAS_BROWSER_ANALYSIS_TIMEOUT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来，他坐下。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
    { excerpt: '？', category: '待定事项', question: '是否为标记？' },
  ] }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'analysis', index: 98, project_id: 'canvas-project', title: '夜景', raw_text: '林渡走来，他坐下。？',
  } })
  assert.ok(created.ok(), await created.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /夜景 · 编辑章节/ }).click()
  const fresh = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
  await button('分析原文').click()
  const id = (await (await fresh).json()).data.task_id
  const result = origin + '/api/v1/film/tasks/' + id + '/result'
  await page.waitForFunction(async path => (await (await fetch(path)).json()).data?.status === 'failed', result)
  await button('分析原文').click()
  await button('确认重试').waitFor()
  await button('确认重试').press('Escape')
  await button('确认重试').waitFor({ state: 'hidden' })
  await button('分析原文').click()
  await button('确认重试').waitFor()
  const second = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
  await button('确认重试').click()
  const retried = await second
  assert.equal(retried.status(), 201, await retried.text())
  assert.deepEqual(retried.request().postDataJSON().followup, { task_id: id, intent: 'retry', accept_duplicate_charge: true })
  const path = origin + '/api/v1/film/tasks/' + (await retried.json()).data.task_id + '/result'
  await page.waitForFunction(async path => (await (await fetch(path)).json()).data?.status === 'succeeded', path)
} finally {
  await cleanup()
}
