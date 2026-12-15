import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-suggestions-', port: 4834, apiPort: 8834, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/suggestions/storyboard-drafts/' + id
  const query = '?project_id=' + project
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const sources = Object.fromEntries(['老李', '李医生', '李师傅', '老周', '周师傅'].map((name, index) => {
    const excerpt = name + (index < 3 ? '左眉有疤' : '手持金色奖杯') + '。'
    return ['甲组。' + excerpt, [{ kind: 'character', name, excerpt, description: name + '站在台前' }]]
  }))
  const texts = Object.keys(sources)
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'empty' })
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'suggestions', project_id: project, title: '交接', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcde'[i], title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（5 场）').click()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  await until(async () => (await calls()).organization_calls?.length === 1)
  const overview = () => send(path + '/cross-scene-objects' + query)
  await until(async () => (await overview()).report)
  const original = await overview()
  const saved = await send(path + '/cross-scene-objects' + query, { revision: original.revision,
    decisions: Object.fromEntries(original.items.map(item => [item.candidate.id,
      { story_id: item.candidate.id, task_id: item.task_id }])) })
  await controls({ report_mode: 'pairs' })
  await page.reload()
  await button('全场对象管理').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report?.id !== original.report.id)
  await page.reload()
  await button('最近整理报告').click()
  const report = page.getByRole('region', { name: '最近整理报告' })
  const checked = report.getByRole('checkbox', { checked: true })
  assert.equal(await checked.count(), 3)
  await checked.first().uncheck()
  assert.equal(await checked.count(), 1)
  await report.getByRole('checkbox').first().check()
  assert.equal(await checked.count(), 3)
  await checked.last().uncheck()
  await button('返回对象').click()
  assert.deepEqual((await send(path + query)).contexts, saved.contexts)
  await button('最近整理报告').click()
  await checked.last().uncheck()
  const submit = page.waitForRequest(req => req.url().includes('/cross-scene-objects') && req.method() === 'POST')
  await button('应用建议（2）').click()
  const applied = (await submit).postDataJSON()
  await until(async () => (await overview()).revision > saved.revision)
  await page.reload()
  const after = await overview()
  assert.ok(after.items.every(item => item.adopted))
  assert.equal(after.items[0].story_id, after.items[1].story_id)
  assert.notEqual(after.items[3].story_id, after.items[4].story_id)
  const rejected = await page.request.post(path + '/cross-scene-objects' + query, {
    headers: { 'X-Storyboard-Window': windowId }, data: { ...applied, revision: after.revision },
  })
  assert.equal(rejected.status(), 409)
  assert.deepEqual((await overview()).items, after.items)
  const member = after.items[1].candidate.id
  const edited = await send(path + '/context' + query, { revision: after.revision, scope: 'object', scene_id: 'b',
    object_action: 'refresh', object_id: member, choices: { [member]: null }, object_description: '人工保留' }, 'PUT')
  const plan = (await overview()).undo
  assert.deepEqual([plan.count, plan.skipped, plan.reasons.dependency], [0, 2, 1])
  await page.reload()
  await button('最近整理报告').click()
  await button('应用建议（1）').click()
  await until(async () => (await overview()).revision > edited.revision)
  const complete = await overview()
  assert.equal(complete.items[3].story_id, complete.items[4].story_id)
  assert.deepEqual(after.items.map(item => [item.candidate, item.image_file_id]), original.items.map(item => [item.candidate, item.image_file_id]))
} finally {
  await cleanup()
}
