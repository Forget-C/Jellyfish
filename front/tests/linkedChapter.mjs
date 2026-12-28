import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

const lines = ['青年林渡跨过时间之门。', '老年林渡拄着手杖迎接年轻的自己。', '林渡转身。', '姐姐阿青把信交给双胞胎妹妹阿蓝。']
const raw = lines.join('\n')
export const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '同一人跨时相见',
  roles: [
    { name: '青年', scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '双胞胎姐姐' }, { unit: 4, excerpt: '阿蓝', name: '阿蓝', attributes: { kind: 'person' }, reason: '双胞胎妹妹' }]

export async function linkedChapter({ page, api, studio, origin, device, implicit = false }) {
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 3').waitFor({ timeout: 12000 })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin, green, blue] = saved.understanding.identity_reading.identities
  const path = studio + '/chapters/' + chapter.id

  const people = studio + '/projects/canvas-project/story-identities'
  let person
  for (const stage of ['青年', '老年']) {
    person = await send(people, {
      request_id: crypto.randomUUID(), expected_revision: person?.revision ?? 0, identity_id: person?.id,
      attributes: { display_name: '林渡', kind: 'person', identification: '穿越者' },
      role: { name: stage, stage, plot_scope: stage === '青年' ? '穿越时' : '迎接时',
        traits: [], evidence: '林家手稿', confirmation: 'confirmed' },
    })
  }
  const sister = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '阿青', kind: 'person', identification: '未关联同名人物' },
  })
  const inspect = role_changes => send(path + '/identity-preview', { role_changes })
  const { evidence } = await inspect({ edits: {}, selections: [] })
  for (const [i, id] of [person.id, ...person.roles.map(role => role.id)].entries()) {
    const option = evidence.find(row => row.owner === lin.id && (i ? row.role_id === lin.roles[i - 1].id : row.kind === 'identity'))
    const change = { edits: {}, project_matches: { [option.key]: id } }
    const { confirmation } = await inspect(change)
    await send(path, { role_changes: { ...change, confirmation } }, 'PATCH')
  }
  if (implicit) {
    const option = evidence.find(row => row.owner === green.id && row.kind === 'identity')
    const change = { edits: {}, project_matches: { [option.key]: sister.id } }
    const { confirmation } = await inspect(change)
    await send(path, { role_changes: { ...change, confirmation } }, 'PATCH')
  }
  const scenes = [
    ['青年过门', lin, lin.roles[0], '青年迈步'],
    ['老年迎接', lin, lin.roles[1], '老年挥手'],
    ['青年翻窗', lin, lin.roles[0], '青年跃出'],
    ['姐姐', green, null, '阿青把信交给双胞胎妹妹阿蓝'],
    ['妹妹', blue, null, '阿蓝接信'],
    ['转身', lin, null, '林渡转身'],
  ]
  const script = { scenes: scenes.map(([name, person, role, text], i) => ({
    id: 's' + i, participants: [{ id: 'p' + i, name, identity_id: person.id, role_id: role?.id }],
    items: [{ id: 'i' + i, kind: 'action', text, participant_ids: ['p' + i] }],
  })) }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  const confirmed = await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  assert.equal(confirmed.structured_script.identity_basis.status, 'confirmed')
  const calls = async () => (await send(api + '/test/runtime-controls')).analysis_calls.length
  const count = await calls()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id
  await page.goto(url)
  await button('新建拍摄方案').click()
  const createdPlan = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
  await button('保存方案').click()
  assert.ok((await createdPlan).ok())
  const roles = ['常规', '老年版', '替身', '姐姐版', '妹妹版']
  const ids = roles.map(() => crypto.randomUUID())
  for (const [i, name] of roles.entries()) {
    await send(studio + '/entities/character', { id: ids[i], project_id: 'canvas-project', name, description: name + '造型' })
  }
  const [plan] = await send(path + '/shooting-plans')
  const target = path + '/shooting-plans/' + plan.id
  const read = storyboardRequests(await device()).send
  const baseline = await read(target)
  const scope = i => ({ chapter_id: chapter.id, plan_id: plan.id, scene_id: 's'+i, participant_id: 'p'+i, item_id: 'i'+i })
  const casting = studio + '/projects/canvas-project/role-casting'
  const view = await read(casting + '/resolve', scope(0))
  assert.equal(view.identity_id, person.id)
  assert.equal(view.role_id, person.roles[0].id)
  assert.deepEqual(view.candidates, [])
  assert.equal(view.default_id, null)
  if (!implicit) assert.equal(await read(casting + '/resolve', scope(3)), null)
  await assert.rejects(read(casting + '/resolve', scope(5)), /422.*请先核对本场参与者和制作取舍/)
  const projectView = i => read(casting + '/' + person.id + '?role_id=' + person.roles[i].id)
  const save = async (i, k, action) => {
    const before = await read(casting + '/resolve', scope(i))
    const body = { ...scope(i), character_id: ids[k], character_name: roles[k], action, basis: before.basis }
    const receipt = await send(casting, body, 'PUT')
    assert.deepEqual(await read(casting + '/resolve', scope(i)), receipt)
    if (i < 2) assert.deepEqual({ ...await projectView(i), basis: receipt.basis }, receipt)
    await assert.rejects(send(casting, body, 'PUT'), /409/)
    return receipt
  }
  return { controls, send, button, chapter, people, person, path, scenes, calls, count, createdPlan, roles, ids,
    plan, target, read, baseline, scope, casting, projectView, save, url }
}
