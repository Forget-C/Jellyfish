import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-org-preview-', port: 5818, apiPort: 9818, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/org-preview/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const names = Array(5).fill('工程师')
  const sources = Object.fromEntries(names.map((name, index) => {
    const excerpt = name + '左眉有疤，负责调试设备。'
    const supplement = index === 1 ? '工程师核查终端。' : index === 3 ? '助理工程师核查终端。' : ''
    return ['甲组。' + index + excerpt + supplement, [{ kind: 'character', name, excerpt, description: '左眉有疤' }]]
  }))
  const texts = Object.keys(sources)
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'empty' })
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'org-preview', project_id: project, title: '交接', index: 0, raw_text: raw })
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
  assert.equal((await calls()).repairs.length, 1, '未返回有效判断时不重复请求')

  const keys = original.items.map(item => item.candidate.id)
  const protectedItem = original.items[4]
  const shared = await send(path + '/cross-scene-objects' + query, {
    revision: original.revision, expected_impact: (await send(path + query)).object_impact, decisions: {},
    shared_descriptions: [{ member_id: keys[4], story_id: keys[4], task_id: protectedItem.task_id,
      appearance_id: 'default', description: '人工指定的青年外观' }],
  })
  await controls({ report_mode: 'engineers', hold_organization: true })
  const members = Object.fromEntries(original.items.map(item => [item.candidate.id, item.task_id]))
  await send(path + '/object-organization' + query, {
    revision: shared.revision, scope: 'all', request_id: crypto.randomUUID(), members,
  })
  await until(async () => (await calls()).organization_calls.length === 2)
  const stories = data => data.items.map(item => item.story_id || item.candidate.id)
  assert.deepEqual(stories(await overview()), keys)
  await controls({ hold_organization: false })
  await until(async () => (await overview()).report.id !== original.report.id)
  const final = await overview()
  assert.deepEqual(stories(final), [keys[0], keys[0], keys[0], keys[3], keys[4]])
  assert.deepEqual(final.report.preview.map(entry => entry.story), stories(final))
  assert.deepEqual(final.report.preview.map(entry => entry.id), keys)
  assert.equal(final.report.preview[3].reason, 'invalid_evidence')
  const { repairs } = await calls()
  assert.equal(repairs.length, 2)
  assert.deepEqual(repairs[1].issues.map(issue => issue.id), [keys[3]])
  assert.equal(final.report.preview[4].reason, 'protected')
  assert.deepEqual(final.report.preview[3].related, [keys[0]])

  // 仅请求保护范围，其他人只供查证，不应产生语义请求。
  await send(path + '/object-organization' + query, {
    revision: final.revision, scope: 'custom', request_id: crypto.randomUUID(),
    members: { [keys[4]]: protectedItem.task_id }, visible: members,
  })
  await until(async () => (await overview()).report.id !== final.report.id)
  assert.equal((await calls()).organization_calls.length, 2)
  const last = await overview()
  assert.deepEqual(stories(last), stories(final))
  assert.equal(last.report.preview[0].reason, 'protected')
  // 唯一未受保护的成员也没有可比较的对象。
  const locked = await send(path + '/cross-scene-objects' + query, {
    revision: last.revision, expected_impact: (await send(path + query)).object_impact, decisions: {},
    shared_descriptions: [{ member_id: keys[0], story_id: keys[0], task_id: members[keys[0]],
      appearance_id: 'default', description: '保留此前三场外观' }],
  })
  await send(path + '/object-organization' + query, {
    revision: locked.revision, scope: 'all', request_id: crypto.randomUUID(), members,
  })
  await until(async () => (await overview()).report.id !== last.report.id)
  assert.equal((await calls()).organization_calls.length, 2)
} finally {
  await cleanup()
}
