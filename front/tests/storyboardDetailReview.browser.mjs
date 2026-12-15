import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-detail-review-', port: 5917, apiPort: 9917, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/detail-review/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const raw = '车间里。顶灯发出白光。'
  const sources = { [raw]: [
    { kind: 'scene', name: '车间', excerpt: '车间里。', description: '宽阔的车间' },
    { kind: 'prop', name: '顶灯', excerpt: '顶灯发出白光。', description: '白光' },
  ] }
  await page.request.post(api + '/test/runtime-controls', { data: { organization_sources: sources, report_mode: 'detail' } })
  await send(studio + '/chapters', { id: 'detail-review', project_id: project, title: '照明', index: 0, raw_text: raw })
  const scenes = [{ id: 'a', title: '车间', span: { start: 0, end: raw.length } }]
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('提取对象').click()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  const overview = () => send(path + '/cross-scene-objects' + query)
  await until(async () => (await overview()).items.length === 2)
  await button('全场对象管理').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report)
  await page.reload()
  const original = await overview()
  assert.equal(original.items.length, 2)
  const [owner, light] = original.items
  assert.equal(original.report.entries.find(item => item.id === light.candidate.id).detail_of, owner.candidate.id)
  await button('最近整理报告').click()
  await button('收回到车间的描述').click()
  const dialog = page.getByRole('dialog', { name: '核对收回到描述' })
  await dialog.getByText('顶灯发出白光。', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: /取.*消/ }).click()
  assert.deepEqual((await overview()).items, original.items)
  await button('收回到车间的描述').click()
  const applied = page.waitForResponse(res => res.url().includes('/resolve-duplicate'))
  await button('确认整合').click()
  assert.equal((await applied).status(), 200)
  await page.reload()
  const after = await overview()
  assert.deepEqual(after.items.map(item => item.candidate.description), ['宽阔的车间；顶灯 · 白光'])
  const ctx = (await send(path + query)).contexts.a
  assert.deepEqual(ctx.merged_sources[owner.candidate.id], ['顶灯发出白光。'])
  assert.ok(!ctx.merged_aliases?.[owner.candidate.id])
  await button('最近整理报告').click()
  await button('撤销上次整理').click()
  await button('确认撤销').click()
  await until(async () => (await overview()).items.length === 2)
  assert.deepEqual((await overview()).items, original.items)
  await page.reload()
  await button('最近整理报告').click()
  await button('收回到车间的描述').click()
  await button('确认整合').click()
  await until(async () => (await overview()).items.length === 1)
  const revision = (await overview()).revision
  await send(path + '/objects' + query + '&scene_id=a&discard_candidate_revision=' + revision + '&request_id=' + crypto.randomUUID(), {})
  await until(async () => {
    const draft = await send(path + query)
    return draft.object_task_ids.a !== owner.task_id && draft.object_task_statuses.a === 'succeeded'
  })
  assert.deepEqual((await overview()).items.map(item => item.candidate.description), ['宽阔的车间；顶灯 · 白光'])
} finally {
  await cleanup()
}
