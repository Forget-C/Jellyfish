import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-dup-members-', port: 4835, apiPort: 8835, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/dup-members/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const actor = (excerpt, description = '左眉有疤') => ({ kind: 'character', name: '林渡', excerpt, description })
  const sources = {
    '甲组。林渡提箱。林渡继续提箱。': [actor('林渡提箱。'), actor('林渡继续提箱。')],
    '甲组。林渡放下箱子。': [actor('林渡放下箱子。')],
    '甲组。林渡举手。林渡继续举手。': [actor('林渡举手。'), actor('林渡继续举手。', '换上外套')],
  }
  sources['甲组。船长挥手。老周随后离船。'] = [
    { ...actor('船长挥手。', '白帽'), name: '船长' }, { ...actor('老周随后离船。', '拄杖'), name: '老周' },
  ]
  sources['甲组。老周拄杖上岸。'] = [{ ...actor('老周拄杖上岸。', '白帽'), name: '老周' }]
  const texts = Object.keys(sources)
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'automatic_duplicates' })
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'dup-members', project_id: project, title: '交接', index: 0, raw_text: raw })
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
  assert.equal(original.items.length, 7)
  const captain = original.items.find(item => item.scene_id === 'd')
  assert.ok(captain.story_id)
  assert.equal(captain.story_id, original.items.find(item => item.scene_id === 'e').story_id)
  assert.equal(captain.candidate.description, '白帽；拄杖')
  const context = (await send(path + query)).contexts.d
  assert.deepEqual(context.merged_sources[captain.candidate.id], ['老周随后离船。'])
  assert.deepEqual(context.merged_aliases[captain.candidate.id], ['老周'])
  const saved = await send(path + '/cross-scene-objects' + query, { revision: original.revision,
    decisions: Object.fromEntries([original.items[0], original.items[3]].map(item => [item.candidate.id,
      { story_id: item.candidate.id, task_id: item.task_id }])) })
  await controls({ report_mode: 'duplicates' })
  await page.reload()
  await button('全场对象管理').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report?.id !== original.report.id)
  await page.reload()
  await button('最近整理报告').click()
  const report = page.getByRole('region', { name: '最近整理报告' })
  const after = await overview()
  assert.equal(after.items.length, 5)
  const state = await send(path + query)
  assert.deepEqual(state.contexts.a.objects, saved.contexts.a.objects)
  assert.deepEqual(state.contexts.c.objects, saved.contexts.c.objects)
  assert.equal(after.items[0].story_id, after.items[1].story_id)
  assert.equal(after.items[2].reason_code, 'updated')
  assert.equal(after.items[2].candidate.description, '换上外套')
  assert.equal(after.items[2].candidate.id, saved.contexts.c.objects[0].id)
  assert.deepEqual(state.contexts.a.merged_sources[after.items[0].candidate.id], ['林渡继续提箱。'])
  await report.getByText(/6 组 → 3 组/).waitFor()
} finally {
  await cleanup()
}
