import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t13\w*$/)
const lines = ['青年林渡跨过时间之门。', '老年林渡拄着手杖迎接年轻的自己。', '林渡转身。', '阿青从20到21岁，换职业、换装、短暂受伤，更换演员。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '同一人跨时相见',
  roles: [
    { name: '青年', scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '连续经历' }]
const { api, studio, origin, device, cleanup, output } = await storyRuntime({
  prefix: 's05b-local-', port: Number(process.env.CAST_PORT || 31213), apiPort: Number(process.env.CAST_PORT || 31213) + 100,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(30000)
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const read = storyboardRequests(await device()).send
  const button = name => page.getByRole('button', { name, exact: true })
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '潮汐', style: '真人都市' })
  const project = origin + '/projects/' + project_id

  const actors = studio + '/entities/actor'
  const create = name => send(actors, { id: crypto.randomUUID(), project_id, name })
  const usual = await create('张晨')
  const regular = await create('江涛')
  const local = await create('林雨')
  const stunt = await create('阿武')
  const role = crypto.randomUUID()
  const roles = studio + '/entities/character'
  await send(roles, { id: role, project_id, name: '青年林渡', default_actor_id: usual.id })
  await page.goto(project + '?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 2').waitFor({ timeout: 12000 })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin] = saved.understanding.identity_reading.identities
  const path = studio + '/chapters/' + chapter.id

  const adopted = await send(path, { structured_script: {
    objects: [],
    scenes: [{
      id: 'home', participants: [{ id: 'young', identity_id: lin.id, role_id: lin.roles[0].id, name: '青年林渡' }, { id: 'old', name: '老年林渡', identity_id: lin.id, role_id: lin.roles[1].id }],
      items: [
        { id: 'before', kind: 'dialogue', text: '我先走了。', participant_ids: ['young'] },
        { id: 'window', kind: 'action', text: '林渡翻窗落地。', participant_ids: ['young', 'old'] },
        { id: 'after', kind: 'dialogue', text: '来吧。', participant_ids: ['young'] },
      ],
    }, {
      id: 'outside', participants: [{ id: 'later', identity_id: lin.id, role_id: lin.roles[0].id, name: '青年林渡' }],
      items: [{ id: 'exit', kind: 'action', text: '青年林渡下楼。', participant_ids: ['later'] }],
    }],
  } }, 'PATCH')
  if (adopted.structured_script.identity_basis.status !== 'confirmed') {
    await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  }
  const url = project + '?tab=chapters&canvases=' + chapter.id
  const prepare = async name => {
    await page.goto(url)
    await button('新建拍摄方案').click()
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await page.getByRole('textbox', { name: '方案名称' }).fill(name)
    const createdPlan = await saved
    assert.equal(createdPlan.status(), 200, await createdPlan.text())
    assert.equal((await createdPlan.json()).data.name, name)
    const target = createdPlan.url()
    await button(/选用制作角色.*林渡/).first().click({ timeout: 5000 })
    await page.getByRole('dialog').getByRole('radio', { name: /青年林渡/ }).check()
    const selected = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === target)
    await button('本场选用').click()
    const result = await selected
    const plan = (await result.json()).data
    assert.deepEqual(await read(target), plan)
    return { target, plan, request: result.request().postDataJSON() }
  }

  const beforeCalls = await send(controls)
  const count = beforeCalls.analysis_calls.length
  const double = crypto.randomUUID()
  await send(roles, { id: double, project_id, name: '翻窗替身' })
  const beforeRole = await read(roles + '/' + role)
  const leave = async () => {
    await button('返回画布列表').click()
    await page.getByRole('dialog', { name: '拍摄准备' }).waitFor({ state: 'hidden' })
  }
  const second = await prepare('乙方案')
  await button('方案选角').first().click()
  await page.getByRole('radio', { name: /张晨/ }).check()
  const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === second.target)
  await button('确认方案选角').click()
  const other = (await (await saving).json()).data
  assert.equal(other.plan_cast[role].id, usual.id)
  await leave()
  const { target, plan } = await prepare('甲方案')
  let request
  console.log(project_id, chapter.id, role, plan.id)
  const save = async name => {
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === target)
    await button(name).click()
    const result = await pending
    assert.equal(result.status(), 200, await result.text())
    request = result.request().postDataJSON()
    const receipt = (await result.json()).data
    assert.deepEqual(await read(target), receipt)
    console.log(JSON.stringify({ revision: receipt.revision, uses: receipt.production_objects.flatMap(o => o.uses) }))
    return receipt
  }
  await button(/选用制作角色.*青年林渡/).last().click()
  await page.getByRole('radio', { name: /青年林渡/ }).check()
  const both = await save('本场选用')
  const later = row => row.production_objects.flatMap(o => o.uses).find(u => u.participant_id === 'later')
  assert.equal(later(both).character_id, role)
  await button('方案选角').first().click()
  await page.getByRole('radio', { name: /江涛/ }).check()
  await save('确认方案选角')
  await button('本场与动作选角').nth(1).click({ timeout: 5000 })
  await page.getByRole('radio', { name: /林雨/ }).check()
  const scene = await save('确认局部选角')
  const uses = row => row.production_objects.flatMap(o => o.uses)
  const young = row => uses(row).filter(u => u.participant_id === 'young')
  assert.deepEqual(young(scene).map(u => u.scene_cast.actor_id), [local.id, local.id, local.id])
  const modal = page.getByRole('dialog', { name: '本场与动作选角' })
  const openAction = async () => {
    await button('本场与动作选角').nth(1).click()
    await modal.getByText(/林渡翻窗落地/).waitFor()
    await modal.getByRole('radio', { name: '本次动作选角' }).check()
  }
  const check = async (actor, character = role) => {
    const row = await save('确认局部选角')
    const [before, action, after] = young(row)
    assert.deepEqual(later(row), later(both))
    assert.equal(row.plan_cast[role].id, regular.id)
    assert.deepEqual(row.structured_script, plan.structured_script)
    assert.deepEqual([before, after], [young(scene)[0], young(scene)[2]])
    assert.deepEqual(uses(row).find(u => u.participant_id === 'old'), uses(scene).find(u => u.participant_id === 'old'))
    assert.deepEqual(action.scene_cast, before.scene_cast)
    if (actor === undefined) assert.equal(action.action_cast, undefined)
    else {
      assert.equal(action.action_cast.status, 'valid')
      assert.equal(action.action_cast.character_id, character)
      assert.equal(action.action_cast.actor_id, actor?.id ?? null)
    }
    await modal.waitFor({ state: 'hidden' })
    return row
  }
  const reopen = async (row, expected) => {
    await leave()
    await page.goto(url)
    await button('甲方案').click()
    await openAction()
    await modal.getByText(expected).waitFor()
    assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.screenshot({ path: output + '/reopen-' + row.revision + '.png' })
    assert.deepEqual(await read(target), row)
    await modal.getByRole('button', { name: /取.*消/ }).click()
  }
  await openAction()
  await modal.getByRole('radio', { name: /阿武/ }).check()
  const actorOnly = await check(stunt)
  for (const patch of [{ item_id: 'unknown' }, { actor_id: 'invalid' }, { scope: 'scene', character_id: double }]) {
    const response = await page.request.put(target, { headers: headers(), data: {
      ...request, revision: actorOnly.revision, local_cast: { ...request.local_cast, ...patch },
    } })
    assert.equal(response.status(), 422)
    assert.deepEqual(await read(target), actorOnly)
  }
  await openAction()
  await modal.locator('summary').click()
  await modal.getByRole('radio', { name: /翻窗替身/ }).check()
  await modal.getByRole('radio', { name: /江涛/ }).check()
  await page.screenshot({ path: output + '/double.png' })
  await check(regular, double)
  await openAction()
  await button('撤销本层指定').click()
  await modal.getByText(/撤销后沿用.*林雨/).waitFor()
  await reopen(await check(undefined), /当前选角.*林雨/)
  await openAction()
  await modal.getByRole('radio', { name: '暂不选角' }).check()
  const blank = await check(null)
  await page.setViewportSize({ width: 390, height: 844 })
  await reopen(blank, /当前选角.*暂不选角/)
  await openAction()
  await modal.getByRole('radio', { name: /阿武/ }).check()
  await check(stunt)
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(/选用制作角色.*青年林渡/).first().click()
  await page.getByRole('radio', { name: /翻窗替身/ }).check()
  const changed = await save('本场选用')
  assert.equal(young(changed)[1].action_cast.status, 'review')
  assert.equal(young(changed)[1].scene_cast.status, 'review')
  const actor = actors + '/' + stunt.id
  const impact = await read(actor + '/removal')
  await send(actor + '?review=' + impact.review, undefined, 'DELETE')
  const missing = await read(target)
  assert.equal(young(missing)[1].action_cast.status, 'unavailable')
  assert.equal(young(missing)[1].action_cast.actor_id, stunt.id)
  assert.deepEqual(await read(second.target), other)
  assert.deepEqual(await read(roles + '/' + role), beforeRole)
  console.log(JSON.stringify({ other: other.id, default: usual.id, missing: young(missing)[1] }))
  const final = await send(controls)
  assert.deepEqual(final.media_calls, [])
  assert.deepEqual(final.calls, beforeCalls.calls)
  assert.equal(final.analysis_calls.length, count)
  console.log('PASS', { analysis: count, media: final.media_calls.length, calls: final.calls.length })
} finally { await cleanup() }
