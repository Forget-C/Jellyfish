import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'model-access-', port: 19229, apiPort: 18229, env: {
    CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate: '细雨中，长桥上走来一人。' } }),
  },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const providers = origin + '/api/v1/llm/providers'
  await page.goto(origin + '/models')
  await page.getByRole('tab', { name: '供应商', exact: true }).waitFor()
  const provider = (await (await page.request.get(providers)).json()).data.items[0]
  await page.getByText(provider.name, { exact: true }).first().waitFor()
  await send(controls, { subject: ['default', 'other'] })
  await page.reload()
  await page.getByText('仅限租户管理员管理模型和供应商').waitFor()
  assert.equal((await page.request.get(providers + '/' + provider.id + '/credentials')).status(), 403)
  const models = await page.request.get(origin + '/api/v1/llm/models')
  assert.equal(models.status(), 200)
  const result = (await models.json()).data.items[0]
  assert.equal(result.name, 'controlled-text')
  assert.ok(result.effective_capabilities)
  assert.deepEqual(result.params, {})
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('长桥')
  await page.getByRole('textbox', { name: '最初创意', exact: true }).fill('独自过桥，寻访旧友。')
  await page.getByRole('button', { name: '生成候选稿', exact: true }).click()
  await page.getByRole('textbox', { name: '候选稿', exact: true }).waitFor()
  assert.equal((await send(controls)).source_calls.length, 1)
} finally {
  await cleanup()
}
