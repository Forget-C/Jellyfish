import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-retry-undo-', port: 5627, apiPort: 9627,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_INPUT_TOKENS: '10900' },
})
try {
  const page = await device()
  const { send, track } = storyboardRequests(page)
  const controls = api + '/test/runtime-controls'
  const configure = data => page.request.post(controls, { data })
  const calls = async () => (await (await page.request.get(controls)).json()).organization_calls
  const project = 'canvas-project'
  const path = studio + '/chapters/retry-undo/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=' + project
  const review = () => send(path + '/cross-scene-objects' + query)
  const objects = Array.from({ length: 5 }, (_, n) => ({
    kind: n === 4 ? 'prop' : 'character', name: n === 4 ? '旅行箱' : '旅客' + n,
    excerpt: '第0' + n + '号旅客拿起旅行箱。', description: '蓝色外观'.repeat(50),
  }))
  const texts = Array.from({ length: 6 }, (_, n) => '甲组。' + n + objects.map(o => o.excerpt).join(''))
  const raw = texts.join('')
  await configure({ report_mode: 'empty', organization_sources: Object.fromEntries(texts.map(text => [text, objects])) })
  await send(studio + '/chapters', { id: 'retry-undo', project_id: project, title: '行李', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 's' + i, title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  const until = async check => {
    for (let i = 0; i < 120; i++) {
      if (await check()) return
      await delay(150)
    }
    assert.fail('未收到预期整理结果')
  }
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('批量提取对象').click()
  await button('提取所选（6 场）').click()
  await until(async () => (await review()).report)
  const original = await review()
  assert.equal(original.items.length, 30)
  await configure({ report_mode: 'numbered', fail_props: true })
  await button('全场对象管理').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await button('重试失败范围').filter({ visible: true }).first().waitFor()
  assert.equal((await review()).undo.count, 20)
  await configure({ fail_props: false })
  await button('重试失败范围').filter({ visible: true }).first().click()
  await until(async () => !Object.keys((await send(path + query)).organization_tasks).length)
  const retried = await review()
  assert.equal(retried.undo.count, 25)
  await page.reload()
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await review()).report.id !== retried.report.id)
  assert.equal((await review()).undo.id, retried.undo.id)
  const count = (await calls()).length
  const other = await device()
  track(other)
  await other.goto(page.url())
  const press = name => other.getByRole('button', { name, exact: true }).click()
  await press('接管编辑')
  await press('最近整理报告')
  await press('撤销上次整理')
  await press('确认撤销')
  await until(async () => !(await review()).undo)
  const restored = await review()
  assert.deepEqual(restored.items.map(item => item.story_id), original.items.map(item => item.story_id))
  assert.equal((await calls()).length, count)

  // 新整理完成后，修改一名旅客，依赖这一归属的五项一起跳过。
  await press('返回对象')
  await press('重新整理')
  await press('开始整理')
  await until(async () => (await review()).undo?.count === 25)
  const changed = await review()
  const traveller = changed.items.find(item => item.scene_id === 's4' && item.candidate.name === '旅客0')
  await send(path + '/candidate-edits' + query, { revision: changed.revision, changes: {
    s4: { task_id: traveller.task_id, items: { [traveller.candidate.id]: { description: '人工保留' } } },
  } }, 'PUT')
  const protectedPlan = (await review()).undo
  assert.deepEqual([protectedPlan.count, protectedPlan.skipped], [20, 5])
  assert.deepEqual(protectedPlan.reasons, { modified: 1, dependency: 4 })
  await other.reload()
  await press('最近整理报告')
  await press('撤销上次整理')
  await press('确认撤销')
  await until(async () => !(await review()).undo)
  const final = await review()
  assert.equal(final.items.find(item => item.candidate.id === traveller.candidate.id).candidate.description, '人工保留')
  assert.equal(new Set(final.items.map(item => item.story_id || item.candidate.id)).size, 25)
} finally {
  await cleanup()
}
