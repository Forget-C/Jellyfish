import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t06\w*$/)
const text = '林渡推门。'
const identities = [{ unit: 1, excerpt: '林渡', name: '林渡', attributes: { kind: 'person' }, reason: '唯一人物' }]
const { api, studio, origin, device: newDevice, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's05b-guest-', port: 31506, apiPort: 31606, env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
const { device, tasks, log } = recordLookTrace(newDevice, output, true)
try {
  const page = await device()
  page.setDefaultTimeout(60000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(text)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 1').waitFor({ timeout: 12000 })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin] = saved.understanding.identity_reading.identities
  const path = studio + '/chapters/' + chapter.id
  const objects = ['门童', '门童', '过客'].map((name, i) => ({ id: 'o' + i, name, origin: 'manual' }))
  const scenes = ['递票', '挥手', '扫地'].map((text, i) => ({
    id: 's' + i, participants: [{ id: 'p' + i, object_id: i === 2 ? 'o1' : 'o0', name: '门童' }],
    items: [{ id: 'a' + i, kind: 'action', text, participant_ids: ['p' + i] }],
  }))
  scenes[0].participants.push({ id: 'lin', name: '林渡', identity_id: lin.id }, { id: 'guest', name: '过客', object_id: 'o2' })
  scenes[0].items.push({ id: 'pass', kind: 'action', text: '过客经过林渡身旁', participant_ids: ['guest', 'lin'] })
  const script = { objects, scenes }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  const confirmed = await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  assert.equal(confirmed.structured_script.identity_basis.status, 'confirmed')
  const before = await send(controls)
  const role = crypto.randomUUID()
  await send(studio + '/entities/character', { id: role, project_id: 'canvas-project', name: '迎宾', description: '蓝帽' })
  const read = storyboardRequests(await device()).send
  const people = studio + '/projects/canvas-project/story-identities'
  const identity = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '门童', identification: '同名无关人员', kind: 'person' },
  })
  const snapshot = () => Promise.all([people, studio + '/projects/canvas-project/story-relations/' + identity.id,
    path, studio + '/entities/character?project_id=canvas-project'].map(url => read(url)))
  const initial = await snapshot()
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id)
  await button('新建拍摄方案').click()
  let target
  const save = async label => {
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button(label).click()
    const response = await pending
    target ??= response.url()
    const plan = await read(target)
    assert.deepEqual((await response.json()).data, plan)
    console.log(label, chapter.id, plan.id, plan.revision)
    return plan
  }
  const region = page.getByRole('region', { name: '制作对象', exact: true })
  const uses = (plan, id) => plan.production_objects.find(o => o.source === 'script' && o.source_id === id).uses
  const positions = ['门外', '窗边']
  const variations = ['袖口干净', '袖口沾泥']
  for (const i of [0, 1]) {
    const scene = '第 ' + (i + 1) + ' 场'
    await button('安排' + scene + ' · 1 · #1 门童').click()
    await page.getByLabel('本次位置').fill(positions[i])
    await save('保存参与安排')
    await button(scene + ' · 门童用途').click()
    await page.getByLabel('本场差异').fill(variations[i])
    await save('保存用途')
    await button(new RegExp('选用制作角色.*' + scene + '.*#1 门童')).click()
    await page.getByText('蓝帽', { exact: true }).click()
    const plan = await save('本场选用')
    assert.deepEqual(uses(plan, 'o0').map(u => u.character_id ?? null), [role, i ? role : null])
    assert.ok(!uses(plan, 'o1')[0].character_id)
  }
  await button('过客 · 新建形象').click()
  await page.getByLabel('形象名称').fill('旅人')
  await page.getByLabel('共同描述').fill('灰布长衫')
  await save('保存形象')
  await button('第 1 场 · 过客用途').click()
  await page.getByLabel('本场默认形象').selectOption({ label: '旅人' })
  await page.getByLabel('本场差异').fill('挽起裤脚')
  const plan = await save('保存用途')
  await page.reload()
  await button(plan.name).click()
  await button('过客 · 编辑旅人').waitFor()
  const reopened = await region.innerText()
  log(['reopened', reopened])
  assert.equal(reopened.match(/本场制作角色 · 迎宾/g)?.length, 2)
  for (const value of ['门童 · 系统列入 · 剧本新增', '第 1 场 · 1 · #1 门童 · 门外 · 递票 · 袖口干净',
    '第 2 场 · 1 · #1 门童 · 窗边 · 挥手 · 袖口沾泥', '第 3 场 · 1 · #1 门童 · 扫地',
    '过客 · 系统列入 · 剧本新增', '过客经过林渡身旁 · 本场默认形象 · 旅人 · 灰布长衫 · 挽起裤脚']) {
    assert.ok(reopened.includes(value), value)
  }
  await region.screenshot({ animations: 'disabled', path: output + '/reopened.png' })
  assert.deepEqual(await read(target), plan)
  assert.deepEqual(uses(plan, 'o0').map(u => [u.scene_id, u.item_id, u.participant_id, u.position, u.character_id]),
    positions.map((position, i) => ['s' + i, 'a' + i, 'p' + i, position, role]))
  const [guest] = uses(plan, 'o2')
  assert.ok(!guest.character_id && !guest.look_photo && !guest.actor_photo)
  const [identitiesBefore, graph, chapterBefore, roles] = initial
  assert.deepEqual(await snapshot(), [identitiesBefore, graph,
    { ...chapterBefore, has_shooting_plan: true, undelivered_count: 1 }, roles])
  const after = await send(controls)
  for (const key of ['analysis_calls', 'media_calls', 'direction_calls']) assert.deepEqual(after[key], before[key])
  console.log('PASS', role, plan.id)
} catch (error) {
  log(['exception', error.stack])
  throw error
} finally {
  await Promise.allSettled(tasks)
  await cleanup()
}
