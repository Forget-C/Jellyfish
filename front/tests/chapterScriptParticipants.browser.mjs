import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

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
  prefix: 's07-participants-', port: 16706, apiPort: 17706,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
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
  const writes = []
  page.on('request', r => {
    if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(r.url())
  })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/初判短章 · 编辑章节/).click()
  await button('剧本').click()
  await button('手动编写').click()
  await button('继续手写').click()
  await button('插入空场').click()
  const field = name => page.getByRole('textbox', { name, exact: true })
  const select = name => page.getByRole('combobox', { name, exact: true })
  const add = async (name, position, role) => {
    await button('添加参与者').last().click({ timeout: 3000 })
    await select('对应对象').last().selectOption({ label: '林渡 · 青年林渡' })
    await field('剧本称呼').last().fill(name)
    await field('参与位置').last().fill(position)
    if (role) await select('适用角色').last().selectOption({ label: role })
  }
  await add('小林', '门外', '青年')
  await add('老林', '门内', '老年')
  await add('小林', '镜中', null)
  const item = async (kind, text, index) => {
    await button('添加' + kind).last().click()
    await field(kind).last().fill(text)
    await select('引用参与者').last().selectOption({ index })
  }
  await item('动作', '走向门口', 1)
  await item('对白', '你是谁？', 1)
  await item('动作', '伸出手杖', 2)
  await item('对白', '我是倒影', 3)
  await page.reload()
  assert.equal(await field('参与位置').last().inputValue(), '镜中')
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const current = await send(path)
  const [scene] = current.structured_script.scenes
  const [young, old, clone] = scene.participants
  assert.deepEqual(scene.participants.map(p => p.identity_id), Array(3).fill(lin.id))
  assert.deepEqual(scene.participants.map(p => p.role_id), [...lin.roles.map(r => r.id), null])
  assert.deepEqual(scene.items.map(i => i.participant_ids), [[young.id], [young.id], [old.id], [clone.id]])
  assert.equal(new Set(scene.participants.map(p => p.id)).size, 3)
  assert.deepEqual(current.understanding, saved.understanding)
  assert.deepEqual(await resources(), before)
  assert.deepEqual(writes, [origin + '/api/v1/studio/chapters/' + chapter.id])
  await button('新增剧本对象').click({ timeout: 3000 })
  await field('对象名称').fill('护士')
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const nurse = async name => {
    await button('添加参与者').last().click()
    await select('对应对象').last().selectOption({ label: '护士 · 人工创作' })
    await field('剧本称呼').last().fill(name)
  }
  await nurse('小护士')
  await item('动作', '推车进门', 4)
  await button('插入空场').click()
  await nurse('护士长')
  await item('对白', '请让一让', 1)
  await page.reload()
  await field('参与位置').nth(1).fill('窗边')
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  await page.reload()
  await button('阅读剧本').click()
  await page.getByText(/小护士.*护士.*人工创作/).first().waitFor()
  await page.getByText(/护士长.*护士.*人工创作/).first().waitFor()
  const after = await send(path)
  const { objects, scenes } = after.structured_script
  assert.equal(objects[0].name, '护士')
  assert.equal(objects[0].origin, 'manual')
  assert.deepEqual(scenes[0].participants.slice(0, 3), [young, { ...old, position: '窗边' }, clone])
  const people = scenes.map(row => row.participants.at(-1))
  assert.notEqual(people[0].id, people[1].id)
  for (const [index, person] of people.entries()) {
    assert.equal(person.object_id, objects[0].id)
    assert.deepEqual(scenes[index].items.at(-1).participant_ids, [person.id])
  }
  assert.deepEqual(after.understanding, saved.understanding)
  assert.equal(after.summary, saved.summary)
  assert.deepEqual(await resources(), before)
  assert.deepEqual(writes, Array(3).fill(origin + '/api/v1/studio/chapters/' + chapter.id))
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 1)
  for (const patch of [
    { participants: [young, old, { ...clone, object_id: objects[0].id }] },
    { participants: [young, old, { ...clone, identity_id: null, object_id: 'missing' }] },
    { participants: [young, old, { ...clone, identity_id: 'outside' }] },
    { participants: [young, old, { ...clone, identity_id: saved.understanding.identity_reading.identities[1].id, role_id: young.role_id }] },
    { participants: [young, old, clone, clone] },
    { items: [{ ...scene.items[0], participant_ids: [people[1].id] }] },
    { items: [{ ...scene.items[0], participant_ids: [young.id, young.id] }] },
  ]) {
    const rejected = await page.request.patch(path, { data: {
      expected_basis_version: after.basis_version, structured_script: { objects, scenes: [{ ...scene, ...patch }] },
    } })
    assert.equal(rejected.status(), 422)
  }
  assert.deepEqual((await send(path)).structured_script, after.structured_script)
  await button('编辑剧本').click()
  const details = page.getByText('对白详情', { exact: true }).first()
  await details.click()
  await field('说话人').first().fill('两位林渡')
  await field('说话对象').first().fill('小护士')
  await field('表达方式').first().fill('电话')
  await field('原稿表演提示').first().fill('迟疑')
  const voice = page.getByRole('group', { name: '第 2 项参与方式', exact: true }).first()
  const link = async (label, index, roles) => {
    if (index) await voice.getByRole('combobox', { name: '追加参与者' }).selectOption({ index })
    const person = voice.getByRole('group', { name: label })
    for (const name of roles) await person.getByRole('checkbox', { name, exact: true }).check({ timeout: 2500 })
  }
  await link('1 · 小林', 0, ['说话人', '仅出声'])
  await link('2 · 老林', 1, ['说话人', '仅出声'])
  await link('4 · 小护士', 2, ['说话对象', '仅提及'])
  await link('3 · 小林', 1, ['实际听见者', '在场'])
  const save = async () => {
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    return (await send(path)).structured_script
  }
  await page.reload()
  const dialogue = (await save()).scenes[0].items[1]
  assert.equal(dialogue.text, '你是谁？')
  assert.deepEqual(dialogue.attributes, { speaker: '两位林渡', addressee: '小护士', delivery: '电话', performance: '迟疑' })
  assert.deepEqual(dialogue.participation[young.id].roles, ['speaker'])
  assert.deepEqual(dialogue.participation[old.id].roles, ['speaker'])
  assert.deepEqual(dialogue.participation[old.id].modes, ['voice'])
  assert.deepEqual(dialogue.participation[people[0].id].roles, ['addressee'])
  assert.deepEqual(dialogue.participation[clone.id].roles, ['listener'])
  await details.click()
  await field('原稿表演提示').first().fill('急促')
  assert.deepEqual((await save()).scenes[0].items[1], {
    ...dialogue, attributes: { ...dialogue.attributes, performance: '急促' },
  })
  await button('新增剧本对象').click()
  await field('对象名称').last().fill('旧照片')
  const participation = n => page.getByRole('group', { name: '第 ' + n + ' 项参与方式', exact: true }).first()
  const mode = (n, name) => participation(n).getByRole('checkbox', { name, exact: true }).check()
  await mode(1, '在场')
  await mode(1, '未露脸')
  await mode(1, '同步倒影')
  await mode(3, '回忆')
  await mode(4, '想象')
  await mode(4, '说话人')
  await button('添加描述').first().click()
  await field('描述').fill('床头照片上的人')
  await participation(6).getByRole('combobox', { name: '引用参与者' }).selectOption({ index: 1 })
  await mode(6, '媒介呈现')
  await select('媒介物件').selectOption({ label: '旧照片' }, { timeout: 2500 })
  await button('添加声音').first().click()
  await field('声音').fill('听筒里传来叹息')
  await participation(7).getByRole('combobox', { name: '引用参与者' }).selectOption({ index: 1 })
  await mode(7, '声源')
  await mode(7, '仅出声')
  const deliveries = ['普通对白', '广播', '录音', '旁白', '画外音', '内心独白']
  for (const delivery of deliveries) {
    await item('对白', '还有谁？', 0)
    await page.getByText('对白详情', { exact: true }).last().click()
    await field('表达方式').last().fill(delivery)
    await field('说话人').last().fill('尚不明确')
  }
  const final = await save()
  const items = final.scenes[1].items
  const first = final.scenes[0].items
  assert.deepEqual(first[0].participation[young.id].modes, ['present', 'hidden', 'reflection'])
  assert.deepEqual(first[2].participation[old.id].modes, ['memory'])
  assert.deepEqual(first[3].participation[clone.id].modes, ['imagined'])
  assert.equal(first[5].participation[young.id].medium_id, final.objects[1].id)
  assert.deepEqual(first[6].participation[young.id].roles, ['source'])
  assert.deepEqual(items.slice(-6).map(row => row.attributes.delivery), deliveries)
  assert.ok(items.slice(-6).every(row => !row.participant_ids.length))
  await page.reload()
  await button('阅读剧本').click()
  const photo = page.getByRole('article').filter({ hasText: '床头照片上的人' })
  await photo.getByText(/媒介呈现.*旧照片/).waitFor()
  await photo.getByRole('button', { name: /小林/ }).click()
  assert.equal(await field('剧本称呼').first().evaluate(el => el === document.activeElement), true)
  await button('阅读剧本').click()
  await photo.getByRole('button', { name: '编辑本项' }).click()
  assert.equal(await field('描述').evaluate(el => el === document.activeElement), true)
  assert.deepEqual(await resources(), before)
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 1)
  const latest = await send(path)
  for (const participation of [
    { [old.id]: { modes: ['present'] } },
    { [young.id]: { roles: ['speaker'] } },
    { [young.id]: { modes: ['present', 'voice'] } },
    { [young.id]: { modes: ['media', 'media'] } },
    { [young.id]: { modes: ['media'], medium_id: 'missing' } },
    { [young.id]: { modes: ['reflection'], medium_id: final.objects[1].id } },
  ]) {
    const rejected = await page.request.patch(path, { data: {
      expected_basis_version: latest.basis_version, structured_script: {
        objects: final.objects, scenes: [{ ...scene, items: [{ ...first[0], participation }] }],
      },
    } })
    assert.equal(rejected.status(), 422)
  }
  assert.deepEqual((await send(path)).structured_script, final)
} finally {
  await cleanup()
}
