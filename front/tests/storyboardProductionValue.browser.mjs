import { restoreDivision } from './restoreDivision.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-production-value-', port: 5528, apiPort: 9528, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultNavigationTimeout(60000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const excerpt = '车间内，工位上放着旧椅子。流水线启动，工人老张按下紧急开关，沿过道至侧门。'
  await send(studio + '/chapters', { id: 'factory', project_id: 'canvas-project', title: '车间', index: 0, raw_text: excerpt })
  const scene = { title: '车间', purpose: '停机', excerpt }
  const row = (name, kind = 'scene', description = '') => ({ name, excerpt: name, kind, description })
  await send(controls, {
    sample_division: { scenes: [scene] },
    organization_sources: { [excerpt]: {
      objects: [row('车间', 'scene', '通过过道到达侧门'), row('工位'), row('过道至侧门'), row('流水线'), row('工人', 'character'), row('老张', 'character')],
      issues: [
        { kind: 'alias', indices: [4, 5], excerpt: '工人老张', reason: '同一人' },
        { kind: 'split', indices: [2], excerpt: '沿过道至侧门', reason: '路线已在车间描述中' },
        { kind: 'category', indices: [3], excerpt: '流水线启动', reason: '可操作设备' },
        { kind: 'missing', indices: [], excerpt: '按下紧急开关', reason: '特写操作部件' },
      ],
      repair: [row('老张', 'character'), row('流水线', 'prop'), row('紧急开关', 'prop', '流水线的紧急开关')],
    } },
  })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await restoreDivision(page, studio, 'factory')
  await button('智能划分').click()
  await button('放弃候选').waitFor()
  await button('确认划分').click()
  await button('提取对象').click()
  const path = studio + '/chapters/factory/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  const query = '?project_id=canvas-project'
  const id = (await send(path + query)).scenes[0].id
  const options = path + '/objects' + query + '&scene_id=' + id
  let result
  for (let i = 0; i < 100; i++) {
    result = await send(options)
    if (['succeeded', 'failed'].includes(result.status)) break
    await delay(150)
  }
  assert.equal(result.status, 'succeeded', result.error)
  assert.deepEqual(result.candidates.map(c => c.kind + c.name).sort(), ['scene车间', 'scene工位', 'character老张', 'prop流水线', 'prop紧急开关'].sort())
  assert.equal(result.candidates.find(c => c.name === '紧急开关').description, '流水线的紧急开关')
  const { note_objects: calls } = await send(controls)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].repair_objects.map(c => c.name), ['过道至侧门', '流水线', '工人', '老张'])
  await send(controls, { organization_sources: { [excerpt]: {
    objects: [row('流水线')],
    issues: [{ kind: 'category', indices: [0], excerpt: '流水线启动', reason: '流水线是可操作设备' }],
    repair: [],
  } } })
  await button('重新提取').click()
  let failed
  for (let i = 0; i < 100; i++) {
    failed = await send(options)
    if (failed.task_id !== result.task_id && ['succeeded', 'failed'].includes(failed.status)) break
    await delay(150)
  }
  assert.equal(failed.status, 'failed')
  assert.equal(failed.candidate_task_id, result.task_id)
  assert.deepEqual(failed.candidates, result.candidates)
} finally {
  await cleanup()
}
