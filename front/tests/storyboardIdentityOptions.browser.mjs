import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-options-', port: 4825, apiPort: 8825, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/options/storyboard-drafts/' + id
  const query = '?project_id=' + project
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const texts = ['甲组。工程师穿新制服。', '乙组。工程师在仓库。', '甲组。工程师出门。', '乙组。工程师回头。']
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'options', project_id: project, title: '归属', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcd'[i], title: '工地' + i, span: { start, end: start + text.length } }
  })
  let draft = await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const add = async (scene_id, description, parent) => {
    draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'object',
      scene_id, object_action: 'add', object_id: 'member', object_kind: 'character', object_name: '工程师',
      object_description: description, expected_impact: draft.object_impact, choices: { member: null },
      appearance_name: '制服', story_ids: parent ? { member: parent.id } : {},
      object_span: { start: 3, end: texts[scene_id === 'a' ? 0 : 1].length },
    }, 'PUT')
    return draft.contexts[scene_id].objects.at(-1)
  }
  const parent = await add('a', '蓝制服')
  const target = await add('a', '白制服', parent)
  await add('b', '仓库员')
  const control = await page.request.post(api + '/test/runtime-controls', { data: { group_members: [
    { name: '工程师', kind: 'character', excerpt: '工程师' },
  ] } })
  assert.ok(control.ok())
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: { c: null, d: null } })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  await until(async () => (await send(path + query)).object_task_statuses.d === 'succeeded')
  await button('全场对象管理').click()
  await button('筛选').click()
  await page.getByRole('group', { name: '筛选', exact: true }).getByLabel('确认状态').click()
  await page.getByText('有归属建议', { exact: true }).filter({ visible: true }).last().click({ timeout: 3000 })
  await button('筛选（1）').click()
  const groups = page.getByRole('navigation', { name: '对象分组' })
  await groups.getByRole('button', { name: /^工程师 人物/ }).first().click()
  const suggestions = page.getByRole('group', { name: '归属建议' })
  await suggestions.getByText('仓库员', { exact: false }).waitFor()
  await suggestions.getByText('蓝制服', { exact: false }).waitFor()
  await suggestions.getByRole('button', { name: /白制服/ }).click()
  const review = async () => (await send(path + '/cross-scene-objects' + query)).items
  await until(async () => (await review()).some(row => !row.adopted && row.appearance_id === target.appearance_id))
  await groups.getByRole('button', { name: /^工程师 人物/ }).last().click()
  await button('保持独立').click()
  await until(async () => Object.keys((await send(path + query)).candidate_edits).length === 2)
  await page.reload()
  await groups.waitFor()
  const pending = (await review()).filter(row => !row.adopted)
  assert.equal(pending.length, 2)
  assert.ok(pending.some(row => row.story_id === parent.id && row.appearance_id === target.appearance_id))
  assert.ok(pending.some(row => row.story_id === row.candidate.id))
} finally {
  await cleanup()
}
