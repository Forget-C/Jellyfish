import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-crowd-', port: 4820, apiPort: 8820, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/crowd/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const members = [
    { kind: 'character', name: '怪手', excerpt: '异怪只伸出怪手。', description: '异怪仅右手出镜', local_group: 'creature' },
    { kind: 'character', name: '处置队', excerpt: '处置队整队。', description: '六名成员列队' },
    { kind: 'character', name: '队长', excerpt: '队长单独上前。', description: '处置队队长' },
    { kind: 'character', name: '另一只手', excerpt: '不知谁的另一只手挥动。', description: '归属未知' },
  ]
  const texts = ['甲组。' + members.map(item => item.excerpt).join(''), '乙组。异怪来了。']
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'crowd', project_id: project, title: '局部', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abc'[i], title: '舞台' + i, span: { start, end: start + text.length } }
  })
  const draft = await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const added = await send(path + '/context' + query, { revision: draft.revision, scope: 'object',
    scene_id: 'b', object_action: 'add', object_id: 'member', object_kind: 'character', object_name: '异怪',
    object_description: '银色', expected_impact: draft.object_impact, choices: { member: null },
    object_span: { start: 3, end: 5 },
  }, 'PUT')
  const identity = added.contexts.b.objects[0].id
  members[0].story_id = identity
  const control = await page.request.post(api + '/test/runtime-controls', { data: { group_members: members, storyboard_release: 100 } })
  assert.ok(control.ok())
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('提取对象').click()
  for (const member of members) {
    const card = page.getByRole('article', { name: member.name + ' · 待确认' })
    await card.waitFor({ timeout: 7000 })
    assert.ok(await card.getByRole('button', { name: '选用', exact: true }).isEnabled())
  }
  const items = (await send(path + '/cross-scene-objects' + query)).items.filter(row => row.scene_id === 'a')
  assert.equal(items.length, members.length)
  assert.equal(new Set(items.map(row => row.story_id ?? row.candidate.id)).size, members.length)
  for (const { candidate } of items) {
    assert.equal(raw.slice(candidate.span.start, candidate.span.end), candidate.excerpt)
    assert.equal(candidate.description, members.find(item => item.name === candidate.name).description)
  }
  const hand = items.find(row => row.candidate.name === '怪手')
  assert.equal(hand.story_id, identity)
  assert.equal(hand.appearance_id, 'default')
  assert.notEqual(items.find(row => row.candidate.name === '另一只手').story_id, identity)
  await page.getByRole('article', { name: '怪手 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByRole('tab', { name: '已确认 1' }).waitFor()
  await button('生成本场分镜').click()
  await page.getByRole('navigation', { name: '场次进度' }).getByText('已完成').first().waitFor()
  const { extraction_instruction, group_designs, group_instruction, media_calls } = await calls()
  assert.equal(group_designs[0].objects[0].description, '异怪仅右手出镜')
  assert.equal(group_designs[0].objects[0].name, '怪手')
  assert.equal(group_designs[0].objects[0].story_id, identity)
  assert.deepEqual(media_calls, [])
  assert.match(extraction_instruction, /群体/)
  assert.match(extraction_instruction, /独立行动/)
  assert.match(group_instruction, /局部出镜/)
} finally {
  await cleanup()
}
