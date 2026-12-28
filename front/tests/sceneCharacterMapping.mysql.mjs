import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t08\w*$/)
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
  prefix: 's05b-role-', port: 31208, apiPort: 31308,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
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

  const scenes = [
    ['青年过门', lin, lin.roles[0], '青年迈步'],
    ['老年迎接', lin, lin.roles[1], '老年挥手'],
    ['青年翻窗', lin, lin.roles[0], '青年跃出'],
    ['姐姐', green, null, '阿青把信交给双胞胎妹妹阿蓝'],
    ['妹妹', blue, null, '阿蓝接信'],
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
  const people = studio + '/projects/canvas-project/story-identities'
  assert.deepEqual((await read(people)).items, [])
  const writes = []
  page.on('request', r => {
    if (r.method() !== 'GET' && /generation|tasks|generate/.test(r.url())) writes.push(r.url())
  })
  const modal = page.getByRole('dialog').filter({ has: page.getByPlaceholder('搜索制作角色') })
  const open = async i => {
    await button(new RegExp('选用制作角色.*#1 ' + scenes[i][0])).click({ timeout: 5000 })
    await modal.getByText(/故事身份/).first().waitFor({ timeout: 3000 })
  }
  await open(0)
  assert.match(await modal.innerText(), /林渡.*青年/)
  const expected = structuredClone(baseline)
  const save = async (i, k) => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/shooting-plans/' + plan.id) && r.request().method() === 'PUT')
    await button('本场选用').click()
    const actual = (await (await receipt).json()).data
    expected.revision++
    const position = expected.production_objects.flatMap(obj => obj.uses).find(row => row.participant_id === 'p' + i)
    Object.assign(position, { character_id: ids[k], character_name: roles[k] })
    assert.deepEqual(actual, expected)
    assert.deepEqual(await read(target), expected)
    console.log(plan.id, actual.revision, actual.production_objects.flatMap(obj => obj.uses).map(u => [u.item_id, u.character_name]))
    await modal.waitFor({ state: 'hidden' })
  }
  const choose = k => modal.getByText(roles[k] + '造型', { exact: true }).click()
  await choose(0)
  await save(0, 0)
  await open(1)
  await choose(0)
  assert.match(await modal.innerText(), /林渡.*青年.*青年迈步/)
  await save(1, 0)
  await open(1)
  await choose(1)
  await save(1, 1)
  await open(2)
  assert.match(await modal.innerText(), /青年迈步.*常规/)
  assert.doesNotMatch(await modal.innerText(), /老年挥手/)
  assert.equal(await button('本场选用').isDisabled(), true)
  await choose(2)
  assert.deepEqual(await read(target), expected)
  await save(2, 2)
  await open(0)
  assert.match(await modal.innerText(), /青年跃出.*替身/)
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await modal.waitFor({ state: 'hidden' })
  for (const i of [3, 4]) {
    await open(i)
    await choose(i)
    await save(i, i)
  }
  await open(4)
  await choose(3)
  assert.match(await modal.innerText(), /共用制作角色/)
  assert.match(await modal.innerText(), /阿青.*默认阶段.*阿青把信交给双胞胎妹妹阿蓝/)
  assert.match(await modal.innerText(), /阿蓝.*默认阶段/)
  assert.match(await modal.innerText(), /双胞胎妹妹/)
  await page.screenshot({ path: output + '/twins.png' })
  await save(4, 3)
  const next = await device({ viewport: { width: 390, height: 844 } })
  await next.goto(url)
  await next.getByRole('button', { name: plan.name, exact: true }).click()
  await next.getByRole("button", { name: "接管方案" }).click()
  await next.getByRole('button', { name: /选用制作角色.*#1 姐姐/ }).click()
  const dialog = next.getByRole('dialog').filter({ has: next.getByPlaceholder('搜索制作角色') })
  assert.match(await dialog.innerText(), /阿蓝.*阿蓝接信.*姐姐版/)
  assert.match(await dialog.innerText(), /双胞胎姐姐/)
  const link = dialog.getByRole('link', { name: /项目故事资料/ })
  const popup = next.waitForEvent('popup')
  await link.click()
  const story = await popup
  await story.waitForURL(origin + '/projects/canvas-project?tab=story')
  await story.close()
  await next.screenshot({ path: output + '/reopened.png' })
  assert.deepEqual(await read(target), expected)
  assert.deepEqual((await read(people)).items, [])
  assert.deepEqual((await read(path)).structured_script, confirmed.structured_script)
  assert.deepEqual(writes, [])
  assert.equal(await calls(), count)
  console.log(chapter.id, plan.id, ids, output)
} finally { await cleanup() }
