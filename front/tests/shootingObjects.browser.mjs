import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const checking = process.argv.includes('--check')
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
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-objects-', port: checking ? 16631 : 16817, apiPort: checking ? 17631 : 17817,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const resources = () => Promise.all(['actor', 'character', 'scene', 'prop', 'costume'].map(kind =>
    send(studio + '/entities/' + kind + '?project_id=canvas-project')))
  const before = await resources()
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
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
  const script = {
    objects: [
      { id: 'crowd', name: '警队', origin: 'manual' }, { id: 'officer', name: '警员', origin: 'manual' },
      { id: 'n', name: '护士', origin: 'manual' }, { id: 'phone', name: '座机', origin: 'manual' },
      { id: 'photo', name: '旧照片', origin: 'manual' }, { id: 'film', name: '录像', origin: 'manual' },
    ],
    scenes: [{
      id: 's1', location: '诊室', participants: [
        { id: 'p1', name: '小林', identity_id: lin.id, position: '门外', role_id: lin.roles[0].id },
        { id: 'elder', name: '老林', identity_id: lin.id, position: '门内', role_id: lin.roles[1].id },
        { id: 'clone', name: '小林', identity_id: lin.id, position: '门外' },
        { id: 'p2', name: '护士长', object_id: 'n' },
        { id: 'p4', name: '阿青', identity_id: saved.understanding.identity_reading.identities[1].id },
        { id: 'p5', name: '值班护士', object_id: 'n', position: '窗边' },
        { id: 'mirror', name: '镜中人', identity_id: lin.id },
        { id: 'team', name: '十名警察', object_id: 'crowd' },
        { id: 'sender', name: '递照片者', object_id: 'officer' },
      ], items: [
        { id: 'i1', kind: 'action', text: '林渡受托保管，摘下工程师的眼镜递给阿旧，阿旧没接住，眼镜跌碎', attributes: { objects: '眼镜' }, participant_ids: ['p1'] },
        { id: 'i2', kind: 'dialogue', text: '等等', attributes: { delivery: '电话', performance: '停两拍再答' }, participant_ids: ['p1', 'p2', 'p4'],
          participation: { p1: { modes: ['voice', 'media'], medium_id: 'phone', roles: ['speaker'] }, p2: { modes: ['present'] }, p4: { modes: ['mentioned'] } } },
        { id: 'i4', kind: 'action', text: '拄杖迎接', participant_ids: ['elder'] },
        { id: 'i5', kind: 'action', text: '转身', participant_ids: ['clone', 'p1'] },
        { id: 'photo1', kind: 'description', text: '儿时合影', participant_ids: ['p1'],
          participation: { p1: { modes: ['media'], medium_id: 'photo' } } },
        { id: 'movie1', kind: 'action', text: '隔屏挥手', participant_ids: ['p1'],
          participation: { p1: { modes: ['media', 'memory'], medium_id: 'film' } } },
        { id: 'mirror1', kind: 'dialogue', text: '别走', participant_ids: ['p1', 'mirror'],
          participation: { p1: { modes: ['present', 'reflection'] }, mirror: { roles: ['speaker'] } } },
        { id: 'handoff', kind: 'action', text: '十名警察中一人递出照片', participant_ids: ['team', 'sender'] },
        { id: 'cup', kind: 'action', text: '茶杯滚落', attributes: { objects: '茶杯' } },
        { id: 'pen', kind: 'action', text: '铅笔滚落', attributes: { objects: '铅笔' } },
        { id: 'decor', kind: 'description', text: '墙边摆着一张木椅和花瓶' },
      ],
    }, {
      id: 's2', participants: [{ id: 'p3', name: '小护士', object_id: 'n' }],
      items: [{ id: 'i3', kind: 'action', text: '进门', participant_ids: ['p3'] }],
    }],
  }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  const confirmed = await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  assert.equal(confirmed.structured_script.identity_basis.status, 'confirmed')
  const calls = async () => (await send(api + '/test/runtime-controls')).analysis_calls.length
  const count = await calls()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id
  await page.goto(url)
  await button('新建拍摄方案').click()
  const objects = tab => tab.getByRole('region', { name: '制作对象', exact: true })
  await objects(page).waitFor({ timeout: 4000 })
  await objects(page).getByText('诊室', { exact: true }).waitFor()
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  const content = await objects(page).innerText()
  for (const value of ['诊室', '眼镜', '门外', '窗边', '仅出声', '护士长', '小护士', '剧本新增']) assert.ok(content.includes(value), content)
  assert.ok(!content.includes('阿青'))
  assert.match(content, /小林.*说话人.*仅出声.*座机.*电话.*停两拍再答.*等等/)
  for (const row of [/小林.*青年.*眼镜跌碎/, /小林.*青年.*等等/, /老林.*老年.*拄杖迎接/, /小林.*阶段待定.*转身/]) assert.match(content, row)
  await objects(page).getByLabel('按剧本场次筛选').selectOption('s1', { timeout: 4000 })
  await objects(page).getByLabel('按对象或剧本称呼筛选').fill('老林')
  assert.match(await objects(page).innerText(), /老林.*老年.*拄杖迎接/)
  assert.doesNotMatch(await objects(page).innerText(), /小林|护士长/)
  await page.getByLabel('本次工作第 2 场').check()
  await button('返回画布列表').click()
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  await button('新建拍摄方案').click()
  await objects(page).getByText('诊室', { exact: true }).waitFor()
  assert.equal(await objects(page).getByLabel('按对象或剧本称呼筛选').inputValue(), '')
  await page.getByRole('textbox', { name: '制作对象名称' }).fill('录音机')
  await page.getByRole('combobox', { name: '适用场次' }).selectOption('s2')
  const createdPlan = page.waitForRequest(r => r.method() === 'PUT' && r.url().includes('/shooting-plans/'))
  await button('添加制作对象').click()
  await objects(page).getByText('录音机', { exact: true }).waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = await send(path + '/shooting-plans/' + plan.id)
  assert.deepEqual(detail.structured_script.scenes[0].items[1].participation.p4.modes, ['mentioned'])
  assert.equal(detail.production_objects.length, 9)
  assert.deepEqual(detail.production_objects.find(o => o.name === '护士').uses.map(u => u.scene_id), ['s1', 's1', 's2'])
  assert.deepEqual(detail.production_objects.find(o => o.name === '林渡').uses.map(u => u.item_id), ['i1', 'i2', 'i4', 'i5', 'i5', 'photo1', 'movie1', 'mirror1', 'mirror1'])
  const body = (await createdPlan).postDataJSON()
  const target = path + '/shooting-plans/' + plan.id
  assert.deepEqual(await send(target, body, 'PUT'), detail)
  for (const patch of [{ scene_id: 'foreign' }, { name: '  ' }, { mode: 'mentioned' }]) {
    const add_object = { ...body.add_object, id: crypto.randomUUID(), ...patch }
    const result = await page.request.put(target, { data: { ...body, revision: plan.revision, add_object } })
    assert.equal(result.status(), 422)
  }
  assert.deepEqual(await send(target), detail)
  const review = page.getByRole('region', { name: '本场制作取舍' })
  await button('第 1 场 · 核对制作取舍').click({ timeout: 3000 })
  const pending = await review.innerText()
  assert.match(pending, /林渡.*形象待定/)
  assert.match(pending, /眼镜.*独立制作待定/)
  assert.doesNotMatch(pending, /警队|护士|录音机/)
  await button('退出核对').click()
  assert.deepEqual(await send(target), detail)
  await button('安排第 1 场 · 4 · #3 小林').click({ timeout: 3000 })
  await page.getByRole('textbox', { name: '本次位置' }).fill('窗下')
  await page.getByRole('textbox', { name: '本次状态' }).fill('淋湿')
  await page.getByRole('checkbox', { name: '单独制作这个参与者' }).check()
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/shooting-plans/*', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    const response = await route.fetch()
    held.resolve()
    await release.promise
    await route.fulfill({ response })
  })
  const update = page.waitForRequest(r => r.method() === 'PUT' && r.url().includes('/shooting-plans/'))
  await button('保存参与安排').click()
  await held.promise
  const state = page.getByRole('textbox', { name: '本次状态' })
  try { await state.fill('半干', { timeout: 3000 }) }
  finally { release.resolve() }
  await objects(page).getByText(/窗下.*淋湿/).waitFor()
  assert.equal(await state.inputValue(), '半干')
  await page.unroute('**/shooting-plans/*')
  const reopenedEditor = page.waitForRequest(r => r.url().endsWith('/editor'))
  await page.reload()
  await button(plan.name).click()
  assert.equal(await state.inputValue({ timeout: 3000 }), '半干')
  await objects(page).getByRole('button', { name: /^取\s*消$/ }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: '放弃修改', exact: true }).click({ timeout: 3000 })
  const result = await send(target)
  assert.deepEqual(result.structured_script, detail.structured_script)
  const people = result.production_objects.filter(o => o.source_id === lin.id)
  assert.deepEqual(people.map(o => o.uses.map(u => u.participant_id)), [['p1', 'p1', 'elder', 'p1', 'p1', 'p1', 'p1', 'mirror'], ['clone']])
  const edit = (await update).postDataJSON()
  assert.equal((await page.request.put(target, { data: edit })).status(), 409)
  edit.edit_token = (await reopenedEditor).postDataJSON().edit_token
  assert.deepEqual(await send(target, edit, 'PUT'), result)
  for (const patch of [{ scene_id: 's2' }, { participant_id: 'p4' }, { item_id: 'i2' }, { state: 'a'.repeat(501) }, { separate_medium: true }]) {
    const data = { ...edit, revision: result.revision, arrangement: { ...edit.arrangement, ...patch } }
    assert.equal((await page.request.put(target, { data })).status(), 422)
  }
  assert.deepEqual(await send(target), result)
  await button('安排第 1 场 · 5 · #1 小林').click()
  await page.getByRole('checkbox', { name: '单独制作媒介物件' }).check({ timeout: 3000 })
  await button('保存参与安排').click()
  await objects(page).getByText('旧照片', { exact: true }).waitFor()
  await button('安排第 1 场 · 7 · #7 镜中人').click()
  await page.getByRole('checkbox', { name: '单独制作这个参与者' }).check()
  await button('保存参与安排').click()
  await objects(page).getByText(/镜中人.*单独制作.*说话人.*别走/).waitFor()
  await button('安排第 1 场 · 4 · #1 小林').click()
  for (const name of ['在场', '未露脸', '想象']) {
    await page.getByRole('checkbox', { name, exact: true }).check({ timeout: 3000 })
  }
  await button('保存参与安排').click()
  await state.waitFor({ state: 'hidden' })
  await objects(page).getByText(/小林.*在场.*未露脸.*想象.*转身/).waitFor()
  const media = await send(target)
  assert.deepEqual(media.production_objects.find(o => o.source_id === 'photo').uses.map(u => u.item_id), ['photo1'])
  assert.ok(!media.production_objects.some(o => o.source_id === 'phone'))
  assert.deepEqual(media.structured_script, detail.structured_script)
  for (const modes of [['present', 'voice'], ['memory', 'memory'], ['mentioned']]) {
    const data = { ...edit, revision: media.revision, arrangement: { ...edit.arrangement, modes } }
    assert.equal((await page.request.put(target, { data })).status(), 422)
  }
  const photo = { ...edit.arrangement, participant_id: 'p1', item_id: 'photo1', modes: ['memory'] }
  const invalid = { ...edit, revision: media.revision, arrangement: photo }
  assert.equal((await page.request.put(target, { data: invalid })).status(), 422)
  assert.deepEqual(await send(target), media)
  await button('第 1 场 · 警队用途').click({ timeout: 4000 })
  await page.getByRole('spinbutton', { name: '群体总人数' }).fill('10')
  await page.getByRole('checkbox', { name: '背景', exact: true }).check()
  await page.getByRole('checkbox', { name: '单列成员 · 警员' }).check()
  const groupRequest = page.waitForRequest(r => r.method() === 'PUT' && r.url().includes('/shooting-plans/'))
  await button('保存用途').click()
  await objects(page).getByText(/共 10 人.*单列 1 人.*其余 9 人.*背景/).waitFor({ timeout: 4000 })
  const groupBody = (await groupRequest).postDataJSON()
  const groupPlan = await send(target)
  assert.deepEqual(await send(target, groupBody, 'PUT'), groupPlan)
  for (const patch of [{ total: 0 }, { members: ['script:crowd'] }, { members: ['script:officer', 'script:officer'] },
    { members: ['manual:' + body.add_object.id] }, { scene_id: 's2' }]) {
    const data = { ...groupBody, revision: groupPlan.revision, object_design: { ...groupBody.object_design, ...patch } }
    assert.equal((await page.request.put(target, { data })).status(), 422)
  }
  assert.deepEqual(await send(target), groupPlan)
  assert.ok(!groupPlan.production_objects.some(obj => obj.name === '木椅'))
  await button('第 1 场 · 眼镜用途').click()
  for (const name of ['造型组成', '道具']) await page.getByRole('checkbox', { name, exact: true }).check()
  const relations = { 转交者: '林渡', 当时持有人: '林渡', 使用者: '林渡', 未接住: '阿旧' }
  for (const [name, value] of Object.entries(relations)) {
    await page.getByRole('textbox', { name, exact: true }).fill(value, { timeout: 3000 })
  }
  await page.reload()
  await button(plan.name).click()
  assert.equal(await page.getByRole('textbox', { name: '转交者', exact: true }).inputValue({ timeout: 3000 }), '林渡')
  const propRequest = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(new URL(target).pathname))
  await button('保存用途').click()
  await objects(page).getByText(/造型组成.*道具/).waitFor({ timeout: 4000 })
  const receipt = await propRequest
  assert.ok(receipt.ok(), await receipt.text())
  const propBody = receipt.request().postDataJSON()
  const propPlan = await send(target)
  assert.deepEqual(propPlan.structured_script, detail.structured_script)
  assert.deepEqual(propPlan, (await receipt.json()).data)
  const { scene_id, object_id } = propBody.object_design
  assert.deepEqual(propPlan.object_designs.find(row => row.scene_id === scene_id && row.object_id === object_id).relations, [
    { item_id: 'i1', giver: '林渡', holder: '林渡', user: '林渡', missed: '阿旧', owner: '', receiver: '' },
  ])
  for (const patch of [{ item_id: 'i2' }, { owner: '人'.repeat(129) }, { image_id: 'unknown' }]) {
    const relation = { ...propBody.object_design.relations[0], ...patch }
    const data = { ...propBody, revision: propPlan.revision, object_design: { ...propBody.object_design, relations: [relation] } }
    assert.equal((await page.request.put(target, { data })).status(), 422)
  }
  await button('第 1 场 · 眼镜用途').click()
  await page.getByRole('textbox', { name: '物主', exact: true }).fill('工程师')
  await button('保存用途').click()
  await objects(page).getByText(/物主 · 工程师/).waitFor({ timeout: 4000 })
  const otherTarget = path + '/shooting-plans/' + crypto.randomUUID()
  const otherPlan = await send(otherTarget, { ...body, name: '另一套拍法', edit_token: crypto.randomUUID() }, 'PUT')
  await button('第 1 场 · 眼镜制作取舍').click({ timeout: 3000 })
  const decide = page.getByRole('combobox', { name: '本次取舍' })
  await decide.selectOption('exclude')
  assert.match(await review.innerText(), /第 1 场 · 1.*眼镜跌碎/)
  assert.match(await review.innerText(), /已有用途.*道具/)
  await button('选用此方式').click()
  await button('保存制作取舍').click()
  await review.waitFor({ state: 'hidden', timeout: 3000 })
  const excluded = await send(target)
  const glasses = excluded.object_designs.find(row => row.object_id === 'prop:i1')
  assert.equal(glasses.choice.method, 'exclude')
  assert.equal(glasses.relations[0].owner, '工程师')
  assert.deepEqual(excluded.structured_script, detail.structured_script)
  const pendingButton = button('第 1 场 · 核对制作取舍')
  await pendingButton.click()
  await review.getByText(/本场可批量处理 2 · 茶杯.*铅笔/).waitFor({ timeout: 3000 })
  assert.match(await review.innerText(), /须单独核对.*林渡/)
  assert.doesNotMatch(await review.innerText(), /眼镜 · 独立制作待定/)
  await decide.selectOption('background')
  await button('预览批量取舍').click()
  await button('取消试选').click()
  await button('退出核对').click()
  assert.deepEqual(await send(target), excluded)
  await pendingButton.click()
  assert.equal(await decide.inputValue(), 'independent')
  assert.ok(await button('保存制作取舍').isDisabled())
  await decide.selectOption('background')
  await button('预览批量取舍').click()
  const batchRequest = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/shooting-plans/' + plan.id))
  await button('确认批量取舍').click()
  await review.waitFor({ state: 'hidden', timeout: 3000 })
  const batchBody = (await batchRequest).postDataJSON()
  const batch = await send(target)
  assert.deepEqual(batch.object_designs.filter(row => row.choice?.method === 'background').map(row => row.object_id),
    ['prop:cup', 'prop:pen'])
  assert.deepEqual(await send(target, batchBody, 'PUT'), batch)
  for (const object_ids of [['prop:cup', 'prop:cup'], ['prop:cup', 'prop:i1'], ['prop:cup', 'missing'], ['prop:cup', 'participant:clone']]) {
    const data = { ...batchBody, revision: batch.revision, object_decision: { ...batchBody.object_decision, object_ids } }
    assert.equal((await page.request.put(target, { data })).status(), 422)
  }
  assert.deepEqual(await send(target), batch)
  await pendingButton.click()
  await review.getByRole('button', { name: '单独核对', exact: true }).first().click()
  await decide.selectOption('exclude')
  assert.match(await review.innerText(), /第 1 场 · 4.*转身.*窗下.*淋湿/)
  await button('退出核对').click()
  await button('第 1 场 · 林渡制作取舍').first().click()
  await decide.selectOption('exclude')
  assert.match(await review.innerText(), /第 1 场 · 2.*等等/)
  assert.match(await review.innerText(), /对白.*等等/)
  await button('退出核对').click()
  for (const [name, method] of [['茶杯', 'part'], ['护士', 'other'], ['警员', 'defer']]) {
    await button('第 1 场 · ' + name + '制作取舍').click()
    await decide.selectOption(method)
    if (method === 'part') await page.getByRole('combobox', { name: '所属对象' }).selectOption('location:s1')
    if (method === 'defer') assert.match(await review.innerText(), /所属群体.*警队/)
    await button('选用此方式').click()
    await button('保存制作取舍').click()
    await review.waitFor({ state: 'hidden', timeout: 3000 })
  }
  const decided = await send(target)
  assert.deepEqual(decided.object_designs.find(row => row.object_id === 'prop:cup').choice,
    { method: 'part', part_of: 'location:s1' })
  assert.ok(!decided.object_designs.some(row => row.scene_id === 's2'))
  assert.deepEqual(decided.structured_script, detail.structured_script)
  for (const part_of of ['prop:cup', 'missing', 'manual:' + body.add_object.id]) {
    const data = { ...batchBody, revision: decided.revision, object_decision: {
      scene_id: 's1', object_ids: ['prop:cup'], choice: { method: 'part', part_of },
    } }
    assert.equal((await page.request.put(target, { data })).status(), 422)
  }
  assert.deepEqual(await send(target), decided)
  await button('护士 · 新建形象').click({ timeout: 3000 })
  await page.getByLabel('形象名称').fill('值班')
  await page.getByLabel('共同描述').fill('白色制服')
  await button('保存形象').click()
  await button('护士 · 编辑值班').waitFor()
  for (const [n, state] of [[1, '出汗'], [2, '淋湿']]) {
    await button('第 ' + n + ' 场 · 护士用途').click()
    await page.getByLabel('本场默认形象').selectOption({ label: '值班' })
    await page.getByLabel('本场差异').fill(state)
    if (n === 1) await page.getByLabel('参考用途与待核实项').fill('仅参考体态，需背面视角，待核实镜面反射', { timeout: 2500 })
    await button('保存用途').click()
    await button('保存用途').waitFor({ state: 'hidden', timeout: 4000 })
  }
  await button('护士 · 编辑值班').click()
  await page.getByLabel('共同描述').fill('白色制服，短袖')
  await button('保存形象').click()
  await objects(page).getByText(/小护士.*白色制服，短袖/).waitFor()
  await button('护士 · 新建形象').click()
  await page.getByLabel('形象名称').fill('换装')
  await page.getByLabel('共同描述').fill('深色雨衣')
  await button('保存形象').click()
  await button('护士 · 编辑换装').waitFor()
  await button('安排第 1 场 · #6 值班护士').click()
  const localRequest = page.waitForRequest(r => r.method() === 'PUT' && r.url().includes('/shooting-plans/'))
  await page.getByLabel('本次形象').selectOption({ label: '换装' }, { timeout: 3000 })
  await page.getByLabel('本次状态').fill('手臂受伤，只能抬到肩高')
  await button('保存参与安排').click()
  await objects(page).getByText(/值班护士.*手臂受伤.*换装.*深色雨衣/).waitFor()
  const localBody = (await localRequest).postDataJSON()
  const withLooks = await send(target)
  assert.deepEqual(await send(target, localBody, 'PUT'), withLooks)
  const [uniform, raincoat] = withLooks.shared_looks
  assert.equal(uniform.description, '白色制服，短袖')
  assert.equal(localBody.arrangement.look_id, raincoat.id)
  assert.equal(withLooks.object_designs.find(row => row.object_id === uniform.object_id && row.scene_id === 's1').look_id, uniform.id)
  for (const action of [
    { shared_look: { ...uniform, description: ' ' } },
    { shared_look: { ...uniform, object_id: 'prop:i1' } },
    { object_design: { ...groupBody.object_design, look_id: uniform.id } },
    { arrangement: { ...edit.arrangement, look_id: uniform.id } },
    { arrangement: { ...localBody.arrangement, look_id: crypto.randomUUID() } },
  ]) {
    const data = { ...localBody, revision: withLooks.revision, arrangement: undefined, ...action }
    assert.equal((await page.request.put(target, { data })).status(), 422)
  }
  assert.deepEqual(await send(target), withLooks)
  if (checking) {
    await page.getByLabel('补查位置').selectOption('decor', { timeout: 4000 })
    await page.getByLabel('制作疑点').selectOption('missing')
    const request = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await button('授权补查制作对象').click()
    const response = await request
    assert.ok(response.ok(), await response.text())
    const job = (await response.json()).data.task_id
    const ingress = response.request().postDataJSON()
    for (const patch of [{ target: 's1' }, { target: 'elsewhere' }, { camera: true }, { object_question: 'identity' }]) {
      const data = { ...ingress, ...patch, request_id: crypto.randomUUID() }
      assert.equal((await page.request.post(target + '/direction-tasks', { data })).status(), 422)
    }
    await page.getByText('模型补充 · 木椅').waitFor()
    const task = await send(api + '/api/v1/film/tasks/' + job + '/result')
    assert.equal(task.usage.plan.requests, 2)
    assert.equal(task.usage.plan.tools, 1)
    const { direction_calls: received } = await send(controls)
    assert.equal(received.length, 2)
    assert.deepEqual(JSON.parse(received[1].at(-1)), { target: 'decor',
      objects: { question: 'missing', text: '墙边摆着一张木椅和花瓶', choices: {}, reserved: [] } })
    assert.doesNotMatch(JSON.stringify(received), /林渡|护士|眼镜|黑场|雨衣|进门/)
    assert.deepEqual(await send(target), withLooks)
    for (const selected of [[2], [0, 0], [-1]]) {
      const data = { ...localBody, arrangement: undefined, revision: withLooks.revision, object_review: { task_id: job, selected } }
      assert.equal((await page.request.put(target, { data })).status(), 422)
    }
    await button('查看设计进度').click()
    const progress = page.getByRole('region', { name: '设计进度' })
    await progress.getByText(/制作对象补查 · 普通建议/).waitFor({ timeout: 5000 })
    await page.getByLabel('选用木椅').check()
    await button('选用并暂缓其余建议').click()
    const panel = page.getByRole('region', { name: '制作对象补查' })
    await panel.getByText(/暂缓 · 花瓶/).waitFor()
    await progress.getByText(/制作对象补查 · 已核对/).waitFor({ timeout: 5000 })
    await button('收起设计进度').click()
    if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/check-desktop.png' })
    const checked = await send(target)
    assert.deepEqual(checked.shared_looks, withLooks.shared_looks)
    assert.deepEqual(checked.object_designs.slice(0, -1), withLooks.object_designs)
    assert.deepEqual(checked.production_objects.slice(0, -1), withLooks.production_objects)
    assert.equal(checked.production_objects.at(-1).name, '木椅')
    assert.equal(checked.production_objects.at(-1).uses[0].scene_id, 's1')
    assert.equal(checked.object_designs.at(-1).choice.method, 'independent')
    await button('授权补查制作对象').click()
    await panel.getByText('模型补充 · 花瓶', { exact: true }).waitFor()
    assert.equal(await panel.getByLabel('选用木椅').count(), 0)
    await panel.getByRole('button', { name: '取消核对', exact: true }).click()
    await page.getByLabel('制作疑点').selectOption('independent')
    const over = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await button('授权补查制作对象').click()
    const bad = (await (await over).json()).data.task_id
    await panel.getByRole('status').filter({ hasText: /.+/ }).waitFor()
    const denied = await send(api + '/api/v1/film/tasks/' + bad + '/result')
    assert.equal(denied.status, 'failed')
    assert.deepEqual(await send(target), checked)
    assert.deepEqual((await send(path)).structured_script, withLooks.structured_script)
    console.log('补查', job, task.usage.plan, checked.revision, checked.object_reviews, await panel.getByRole('status').innerText())
  }
  const file = id => studio + '/files/' + id
  const upload = async (name, project_id = 'canvas-project') => {
    const buffer = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
    const response = await page.request.post(file('upload'), { multipart: {
      project_id, file: { name, mimeType: 'image/png', buffer: Buffer.from(buffer, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.id
  }
  const front = await upload('front.png')
  const useImage = async (title, image) => {
    await button(title + '用途').first().click()
    await page.getByLabel('参考用途与待核实项').fill('仅供体态，不露脸')
    if (image) {
      await button('选择项目参考图').click({ timeout: 3000 })
      await button('选用 ' + image).click()
    } else await button('解除本处参考图').click()
    await button('保存用途').click()
    await button('保存用途').waitFor({ state: 'hidden', timeout: 4000 })
  }
  const linTitle = '第 1 场 · 林渡'
  await useImage(linTitle, 'front')
  assert.equal((await send(file(front))).usage_count, 1)
  assert.equal((await page.request.delete(file(front) + '?project_id=canvas-project')).status(), 409)
  const foreignProject = await send(studio + '/projects', { id: crypto.randomUUID(), name: '别处', style: '真人都市' })
  const foreign = await upload('front.png', foreignProject.id)
  const referenced = await send(target)
  const linDesign = referenced.object_designs.find(row => row.reference_file_id === front)
  assert.equal(linDesign.object_id, people[0].id)
  const { choice, reference_note, reference_file_id, ...oldDesign } = linDesign
  const changeDesign = object_design => ({ ...localBody, revision: referenced.revision, arrangement: undefined, object_design })
  for (const [patch, status] of [
    [{ reference_file_id: foreign }, 409],
    [{ reference_file_id: 'missing' }, 409],
    [{ reference_note: ' ' }, 422],
    [{ reference_note: 'x'.repeat(1001) }, 422],
    [{ scene_id: 's2' }, 422],
  ]) {
    const data = changeDesign({ ...oldDesign, reference_file_id, reference_note, ...patch })
    assert.equal((await page.request.put(target, { data })).status(), status)
  }
  await send(controls, { unavailable_media_key: 'files/' + front + '.png' })
  const unavailableImage = changeDesign({ ...oldDesign, reference_file_id, reference_note: '不可读取时不能改用' })
  assert.equal((await page.request.put(target, { data: unavailableImage })).status(), 409)
  await send(controls, { unavailable_media_key: '' })
  assert.deepEqual(await send(target), referenced)
  await useImage('第 2 场 · 护士', 'front')
  const two = await send(file(front))
  assert.equal(two.usage_count, 2)
  assert.deepEqual(two.plan_locations.map(row => row.scene_id).sort(), ['s1', 's2'])
  const back = await upload('back.png')
  await useImage('第 2 场 · 护士', 'back')
  assert.equal((await send(file(front))).plan_locations[0].object_id, linDesign.object_id)
  assert.equal((await send(file(back))).plan_locations[0].scene_id, 's2')
  await useImage('第 2 场 · 护士')
  assert.equal((await send(file(back))).usage_count, 0)
  assert.ok((await page.request.get(file(back) + '/download')).ok())
  const now = await send(target)
  const legacy = await send(target, { ...changeDesign(oldDesign), revision: now.revision }, 'PUT')
  assert.deepEqual(legacy.object_designs.find(row => row.reference_file_id === front), linDesign)
  const next = await device({ viewport: { width: 375, height: 768 } })
  await next.goto(url)
  await next.getByRole('button', { name: plan.name, exact: true }).click()
  await objects(next).getByText('录音机', { exact: true }).waitFor()
  assert.match(await objects(next).innerText(), /录音机[\s\S]*手动添加\s*第 2 场 · 在场/)
  if (checking) {
    assert.match(await objects(next).innerText(), /木椅 · 模型补充 · 人工选用/)
    const history = next.getByRole('region', { name: '制作对象补查' })
    await history.getByText(/已选用 · 木椅/).waitFor()
    await history.getByText(/暂缓 · 花瓶/).waitFor()
    if (process.env.JELLYFISH_BROWSER_OUTPUT) await history.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/check-mobile.png' })
    assert.equal((await send(target)).production_objects.filter(row => row.name === '木椅').length, 1)
  }
  const reopened = await objects(next).innerText()
  assert.match(reopened, /仅参考体态，需背面视角，待核实镜面反射/)
  assert.match(reopened, /护士长.*值班.*白色制服，短袖.*出汗/)
  assert.match(reopened, /值班护士.*只能抬到肩高.*本次形象.*换装.*深色雨衣/)
  assert.doesNotMatch(reopened, /(护士长|小护士).*手臂受伤/)
  assert.match(reopened, /小护士.*值班.*白色制服，短袖.*淋湿/)
  assert.match(reopened, /小林.*阶段待定.*窗下.*淋湿.*转身/)
  assert.match(reopened, /小林.*青年.*门外.*在场.*未露脸.*想象.*转身/)
  assert.match(reopened, /老林.*老年.*门内.*拄杖迎接/)
  assert.match(reopened, /小林.*说话人.*仅出声.*座机.*电话.*停两拍再答.*等等/)
  assert.match(reopened, /小林.*媒介呈现.*旧照片.*儿时合影/)
  assert.match(reopened, /小林.*回忆.*录像.*隔屏挥手/)
  assert.match(reopened, /小林.*同步倒影.*别走/)
  assert.match(reopened, /镜中人.*单独制作.*说话人.*别走/)
  assert.match(reopened, /共 10 人.*单列 1 人.*其余 9 人.*背景.*警员/)
  assert.match(reopened, /所属群体.*警队/)
  for (const value of ['本方案不出镜', '其他对象的一部分 · 诊室', '作为背景', '其他方式', '暂缓']) {
    assert.ok(reopened.includes('人工选择 · ' + value), value)
  }
  assert.match(reopened, /造型组成.*道具/)
  assert.match(reopened, /物主 · 工程师.*转交者 · 林渡.*当时持有人 · 林渡.*使用者 · 林渡.*未接住 · 阿旧/)
  assert.doesNotMatch(reopened, /接收者 · 阿旧/)
  assert.ok(reopened.includes(front))
  assert.ok(reopened.includes('仅供体态，不露脸'))
  assert.deepEqual(await send(otherTarget), otherPlan)
  assert.deepEqual(await resources(), before)
  assert.equal(await calls(), count)
  assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
  await send(controls, { subject: ['default', 'admin'], denied_chapter: chapter.id })
  const hidden = await send(file(front))
  assert.equal(hidden.visible_usage_count, 0)
  assert.deepEqual(hidden.plan_locations, [])
  assert.equal((await page.request.delete(file(front) + '?project_id=canvas-project')).status(), 409)
  await send(controls, { subject: ['other', 'admin'] })
  assert.equal((await page.request.get(file(front))).status(), 404)
  assert.equal((await page.request.get(target)).status(), 404)
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await send(file(front))).usage_count, 1)
  console.log(plan.id, reopened)
} finally { await cleanup() }
