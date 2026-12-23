import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's02d-task-access-', port: 19236, apiPort: 18236,
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate: '她在雨里走过长桥。' } }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await field('章节名称').fill('长桥')
  await field('最初创意').fill('独自过桥，寻访旧友。')
  const accepted = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks') && r.request().method() === 'POST')
  await button('生成候选稿').click()
  const response = await accepted
  assert.equal(response.status(), 201, await response.text())
  const id = (await response.json()).data.task_id
  await field('候选稿').waitFor()
  await page.goto(origin)
  await button('任务中心').click()
  await button(/历\s*史/).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  await history.getByRole('button', { name: '查看结果' }).click()
  const result = page.getByRole('dialog', { name: '任务结果' })
  await result.getByText('admin', { exact: true }).waitFor()
  await result.getByText('用户提交', { exact: true }).waitFor()
  await result.getByRole('button', { name: /Close|关闭/ }).click()
  await send(controls, { subject: ['default', 'reader'] })
  const listed = page.waitForResponse(r => r.url().includes('/film/tasks?limit=25'))
  await history.getByRole('button', { name: /刷\s*新/ }).click()
  assert.deepEqual((await (await listed).json()).data, { items: [], next_cursor: null })
  await history.getByRole('button', { name: '查看结果' }).waitFor({ state: 'hidden' })
  assert.equal((await page.request.get(api + '/api/v1/film/tasks/' + id + '/result')).status(), 404)
  assert.equal((await send(controls)).source_calls.length, 1)
} finally {
  await cleanup()
}
