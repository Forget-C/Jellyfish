import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t09\w*$/)
const lines = ['青年林渡跨过时间之门。', '老年林渡拄着手杖迎接年轻的自己。', '林渡转身。', '姐姐阿青把信交给双胞胎妹妹阿蓝。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '同一人跨时相见',
  roles: [
    { name: '青年', scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '双胞胎姐姐' }, { unit: 4, excerpt: '阿蓝', name: '阿蓝', attributes: { kind: 'person' }, reason: '双胞胎妹妹' }]
const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's05b-role-', port: 31209, apiPort: 31309,
  env: { STORY_ACCESS_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device()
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
  await send(people, {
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
  assert.equal(await read(casting + '/resolve', scope(3)), null)
  await assert.rejects(read(casting + '/resolve', scope(5)), /422.*请先核对本场参与者和制作取舍/)
  const projectView = i => read(casting + '/' + person.id + '?role_id=' + person.roles[i].id)
  const save = async (i, k, action) => {
    const before = await read(casting + '/resolve', scope(i))
    const body = { ...scope(i), character_id: ids[k], character_name: roles[k], action, basis: before.basis }
    const receipt = await send(casting, body, 'PUT')
    assert.deepEqual(await read(casting + '/resolve', scope(i)), receipt)
    assert.deepEqual({ ...await projectView(i), basis: receipt.basis }, receipt)
    await assert.rejects(send(casting, body, 'PUT'), /409/)
    return receipt
  }
  const candidate = await save(0, 0, 'candidate')
  assert.equal(candidate.default_id, null)
  assert.deepEqual(candidate.candidates, [{ id: ids[0], name: roles[0] }])
  const older = await save(1, 0, 'default')
  const younger = await save(0, 0, 'default')
  assert.equal(younger.default_id, ids[0])
  assert.equal(older.default_id, ids[0])
  assert.deepEqual(await read(target), baseline)
  const other = target.replace(plan.id, crypto.randomUUID())
  const original = (await createdPlan).request().postDataJSON()
  const secondInput = { ...original, name: '另一方案', edit_token: crypto.randomUUID() }
  const otherPlan = await send(other, secondInput, 'PUT')
  const second = await send(other, { ...secondInput, revision: otherPlan.revision,
    scene_character: { scene_id: 's0', participant_id: 'p0', item_id: 'i0', character_id: ids[1] },
  }, 'PUT')
  assert.equal(second.production_objects.flatMap(r => r.uses).find(r => r.participant_id === 'p0').character_id, ids[1])
  const actor = await send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: 'canvas-project', name: '演员甲' })
  const character = studio + '/entities/character/' + ids[2]
  await assignActor(send, character, actor.id)
  const actorBefore = await read(character)
  const storyBefore = await read(people)
  const olderBefore = await projectView(1)
  const youngBefore = await projectView(0)
  const modal = page.getByRole('dialog').filter({ has: page.getByPlaceholder('搜索制作角色') })
  const choose = async (i, k) => {
    await button(new RegExp('选用制作角色.*#1 ' + scenes[i][0])).click()
    await modal.getByText(roles[k] + '造型', { exact: true }).click()
  }
  await choose(3, 3)
  await modal.getByText('未关联明确的项目故事角色').waitFor({ timeout: 4000 })
  assert.equal(await button('设为项目默认').count(), 0)
  const invalid = { ...scope(3), character_id: ids[3], character_name: roles[3], action: 'default', basis: younger.basis }
  await assert.rejects(send(casting, invalid, 'PUT'), /409/)
  await assert.rejects(send(casting, { ...invalid, ...scope(0), item_id: 'missing' }, 'PUT'), /422/)
  await assert.rejects(send(casting, { ...invalid, ...scope(0), character_id: crypto.randomUUID() }, 'PUT'), /422/)
  assert.deepEqual(await projectView(0), youngBefore)
  const savedPlan = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await button('本场选用').click()
  const before = (await (await savedPlan).json()).data
  assert.equal(before.production_objects.flatMap(r => r.uses).find(r => r.participant_id === 'p3').character_id, ids[3])
  await modal.waitFor({ state: 'hidden' })
  await choose(0, 2)
  const nextWrite = () => page.waitForResponse(r => r.url().endsWith('/role-casting') && r.request().method() === 'PUT')
  const candidateWrite = nextWrite()
  await button('加入项目候选').click()
  const candidateReceipt = (await (await candidateWrite).json()).data
  await modal.locator('p').filter({ hasText: /项目候选.*替身/ }).waitFor()
  const pending = await projectView(0)
  assert.deepEqual({ ...pending, basis: candidateReceipt.basis }, candidateReceipt)
  assert.equal(pending.default_id, ids[0])
  assert.deepEqual(pending.candidates.map(c => c.id), [ids[0], ids[2]])
  await button('设为项目默认').click()
  assert.match(await modal.innerText(), /林渡.*青年/)
  assert.match(await modal.innerText(), /常规.*→.*替身/)
  await button('确认设为项目默认').waitFor()
  await modal.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  await page.screenshot({ path: output + '/preview.png', animations: 'disabled' })
  await send(controls, { denied_story_project: 'canvas-project' })
  await assert.rejects(send(casting, { ...scope(0), character_id: ids[2], character_name: roles[2],
    action: 'default', basis: candidateReceipt.basis }, 'PUT'), /403/)
  await send(controls, { denied_story_project: null })
  await button('取消变更').click()
  assert.deepEqual(await projectView(0), pending)
  await button('设为项目默认').click()
  const updated = nextWrite()
  await button('确认设为项目默认').click()
  const receipt = (await (await updated).json()).data
  assert.equal(receipt.default_id, ids[2])
  assert.deepEqual(receipt.candidates.map(c => c.id), [ids[0], ids[2]])
  assert.deepEqual({ ...await projectView(0), basis: receipt.basis }, receipt)
  assert.deepEqual(await read(casting + '/resolve', scope(0)), receipt)
  assert.deepEqual(await projectView(1), olderBefore)
  assert.deepEqual(await read(target), before)
  assert.deepEqual(await read(other), second)
  assert.deepEqual(await read(people), storyBefore)
  assert.deepEqual(await read(character), actorBefore)
  assert.equal(await calls(), count)
  console.log(JSON.stringify({ chapter: chapter.id, plans: [plan.id, second.id], actor: actor.id, older, receipt }))
} finally { await cleanup() }
