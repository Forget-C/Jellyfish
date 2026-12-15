import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-temporary-', port: 4822, apiPort: 8822, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/temporary/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const states = ['大屏正常播放。', '信号中断，画面雪花。', '大屏黑屏。', '屏幕玻璃破裂。']
  const texts = ['甲组。' + states.join('')]
  const actors = states.map((excerpt, i) => ({
    kind: 'prop', local_group: 'screen', name: '大屏', excerpt, description: excerpt,
    ...(i ? { appearance_kind: i === 3 ? 'condition' : 'temporary', appearance_name: ['正常', '雪花', '黑屏', '破裂'][i] } : {}),
  }))
  const setup = await page.request.post(api + '/test/runtime-controls', { data: { group_members: actors } })
  assert.ok(setup.ok())
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'temporary', project_id: project, title: '大屏', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abc'[i], title: '机房' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('提取对象').click()
  await page.getByRole('article', { name: /大屏.*待确认/ }).first().waitFor({ timeout: 8000 })
  const { items } = await send(path + '/cross-scene-objects' + query)
  assert.equal(items.length, 2)
  assert.equal(items[0].story_id, items[1].story_id)
  assert.equal(items[0].appearance_id, 'default')
  assert.match(items[0].candidate.description, /正常播放.*雪花.*黑屏/)
  assert.notEqual(items[1].appearance_id, 'default')
  const draft = await send(path + query)
  assert.equal(draft.appearances[items[1].story_id][items[1].appearance_id].name, '破裂')
  assert.equal((await calls()).model_invocations, 1)
  // 分场提取误把花屏、黑屏识别为持久形象。合并时保留严重破损形象。
  const controls = api + '/test/runtime-controls'
  const { send: request } = storyboardRequests(page, controls)
  const multi = studio + '/chapters/screen/storyboard-drafts/' + crypto.randomUUID()
  const uniforms = ['短发，袖口有油污，维修服', '维修服，短发']
  const hair = ['长发', '短发']
  const parts = states.map((state, i) => '甲组。A17机房，' + state + (i < 2 ?
    '工号6754，' + uniforms[i] + '。' : '工号8832，' + hair[i - 2] + '。'))
  const source = parts.join('')
  await request(studio + '/chapters', { id: 'screen', project_id: project, title: '机房', index: 1, raw_text: source })
  const configured = await request(multi + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(source).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '机房' + i,
      span: { start: source.indexOf(part), end: source.indexOf(part) + part.length } })) }, 'PUT')
  await request(controls, { report_mode: 'screens-first', organization_sources: Object.fromEntries(parts.map((part, i) =>
    [part, [{ ...actors[i], excerpt: 'A17机房，' + states[i], appearance_kind: 'condition',
      appearance_name: ['正常', '雪花', '黑屏', '破裂'][i] }, {
      kind: 'character', name: i < 2 ? '小张' : '小王', excerpt: part.slice(part.indexOf('工号')),
      description: i < 2 ? uniforms[i] : hair[i - 2],
    }]])) })
  await request(multi + '/object-batch' + query, { revision: configured.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(parts.map((_, i) => ['s' + i, null])) })
  for (let i = 0; i < 120; i++) {
    const result = await request(multi + query)
    if (Object.keys(result.object_task_ids).length === 4 && !Object.keys(result.organization_tasks).length
        && (await calls()).organization_calls?.length) break
    await delay(100)
  }
  const review = await request(multi + '/cross-scene-objects' + query)
  const screens = result => result.items.filter(row => row.candidate.kind === 'prop')
  assert.equal(new Set(screens(review).map(item => item.appearance_id)).size, 4)
  await request(controls, { report_mode: 'screens' })
  await request(multi + '/object-organization' + query, { revision: review.revision, scope: 'custom',
    request_id: crypto.randomUUID(), members: Object.fromEntries(screens(review).map(item => [item.candidate.id, item.task_id])),
    visible: Object.fromEntries(review.items.map(item => [item.candidate.id, item.task_id])) })
  for (let i = 0; i < 120; i++) {
    if (!Object.keys((await request(multi + query)).organization_tasks).length) break
    await delay(100)
  }
  const rows = screens(await request(multi + '/cross-scene-objects' + query))
  assert.equal(rows.length, 4)
  assert.equal(new Set(rows.map(item => item.story_id)).size, 1)
  assert.deepEqual(rows.map(item => item.candidate.description), states)
  assert.deepEqual(rows.slice(0, 3).map(item => item.appearance_id), ['default', 'default', 'default'])
  assert.notEqual(rows[3].appearance_id, 'default')
  const staff = review.items.filter(row => row.candidate.name === '小张')
  const looks = (await request(multi + query)).appearances
  assert.equal(looks[staff[0].story_id]?.default?.description, '短发；维修服')
  assert.deepEqual(staff.map(row => row.candidate.description), ['袖口有油污', ''])
  const uncertain = review.items.filter(row => row.candidate.name === '小王')
  assert.deepEqual(uncertain.map(row => row.candidate.description), hair)
  assert.ok(uncertain.every(row => review.report.entries.find(entry => entry.id === row.candidate.id).reason === 'ambiguous'))
} finally {
  await cleanup()
}
