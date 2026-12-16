import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-single-budget-', port: 49561, apiPort: 49562, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_OPERATION: 'single' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/clues/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const texts = ['台边摆着一把旧椅子。', '他举起旧椅子。', '窗外天亮。']
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'clues', project_id: project, title: '旧椅', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abc'[i], title: '舞台' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await page.getByText(/补分析跨场线索：舞台0、舞台1、舞台2/).waitFor({ timeout: 3000 })
  await button('提取对象').click()
  for (let i = 0; i < 100; i++) {
    if (['failed', 'succeeded'].includes((await send(path + query)).object_task_statuses.a)) break
    await page.waitForTimeout(100)
  }
  const draft = await send(path + query)
  assert.deepEqual(draft.object_task_statuses, { a: 'failed' })
  assert.deepEqual(draft.object_clue_scope, [])
  assert.equal((await calls()).clue_calls.length, 1)
  assert.equal((await calls()).clue_inputs?.length ?? 0, 0)
  await button('重试提取').click()
  for (let i = 0; i < 100; i++) {
    const retried = await send(path + query)
    if (retried.object_task_ids.a !== draft.object_task_ids.a &&
        ['failed', 'succeeded'].includes(retried.object_task_statuses.a)) break
    await page.waitForTimeout(100)
  }
  const retry = await send(path + query)
  assert.notEqual(retry.object_task_ids.a, draft.object_task_ids.a)
  assert.deepEqual(retry.object_task_statuses, { a: 'failed' })
  assert.equal((await calls()).clue_inputs?.length ?? 0, 0)
} finally {
  await cleanup()
}
