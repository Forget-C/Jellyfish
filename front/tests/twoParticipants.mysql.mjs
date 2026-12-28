import { recordLookTrace } from './recordLookTrace.mjs'
import { selectImage } from './lookConfirmations.mjs'
import { appendFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t(?:22|31)\w*$/)

const trace = process.argv.includes('--trace')
const port = trace ? 31231 : 31222
const lines = ['青年林渡向门右递出怀表。', '老年林渡拄着手杖接住怀表。', '林渡转身。', '阿青从20到21岁，换职业、换装、短暂受伤，更换演员。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '同一人跨时相见',
  roles: [
    { name: '青年', scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '连续经历' }]
const { api, studio, origin, device: newDevice, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's05b-two-', port, apiPort: port + 100,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
const { device, tasks, log } = recordLookTrace(newDevice, output, trace)
async function run() {
  const page = await device({ hasTouch: trace })
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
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

  const person = (id, name, position, role = 0) => ({ id, name, position, identity_id: lin.id, role_id: lin.roles[role].id })
  const script = { objects: [], scenes: [
    { id: 'gate', participants: [person('young', '青年林渡', '门左'), person('old', '老年林渡', '门右', 1)], items: [
      { id: 'give', kind: 'action', text: lines[0], participant_ids: ['young'] },
      { id: 'take', kind: 'action', text: lines[1], participant_ids: ['old'] },
    ] },
    { id: 'mirror', participants: [person('left', '递表者', '窗左'), person('right', '接表者', '窗右')], items: [
      { id: 'pass', kind: 'action', text: '左边林渡递出怀表，右边林渡接住。', participant_ids: ['left', 'right'] },
      { id: 'say', kind: 'dialogue', text: '收好。', participant_ids: ['left'] },
      { id: 'again', kind: 'dialogue', text: '别弄丢了。', participant_ids: ['left'] },
    ] },
  ] }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  if (adopted.structured_script.identity_basis.status !== 'confirmed') {
    await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  }
  const before = await send(controls)
  const read = storyboardRequests(await device()).send
  const project_id = 'canvas-project'
  const actor = await send(studio + '/entities/actor', { id: crypto.randomUUID(), name: '江涛', project_id })
  const buffers = new Map()
  const prepare = async (name, colors, view_angle) => {
    const id = crypto.randomUUID()
    const roles = studio + '/entities/character'
    await send(roles, { id, name, project_id })
    const url = roles + '/' + id + '/looks'
    const images = []
    for (const color of colors) {
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
        '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const response = await page.request.post(url + '/uploads', {
        multipart: { file: { name: color + '.png', mimeType: 'image/png', buffer } },
      })
      assert.ok(response.ok(), await response.text())
      buffers.set((await response.json()).data, buffer)
      images.push({ upload_id: (await response.json()).data, view_angle })
    }
    const look = await send(url + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
    return { ...look.images.at(-1), character_id: id }
  }
  const young = await prepare('青衣', ['red', 'green'], 'RIGHT')
  const old = await prepare('白衣', ['blue'], 'FRONT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id)
  await button('新建拍摄方案').click()
  let target, body
  const save = async name => {
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button(name).click()
    const result = await pending
    body = result.request().postDataJSON()
    target = result.url()
    const receipt = await result.json()
    const reread = await read(target)
    appendFileSync(output + '/receipts.jsonl', JSON.stringify({ receipt, reread }) + '\n')
    assert.ok(result.ok(), JSON.stringify(receipt))
    assert.deepEqual(receipt.data, reread)
    return reread
  }
  await save('保存方案')
  page.setDefaultTimeout(7000)
  const place = label => '.*· ' + (label === '老年林渡' ? 2 : 1) + ' · #. ' + label
  const open = label => button(new RegExp('选用定妆照' + place(label))).click()
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const choose = async (label, role, angle, purpose, order, reuse) => {
    await button(new RegExp('选用制作角色' + place(label))).click()
    await page.getByRole('radio', { name: role }).check()
    await save('本场选用')
    await open(label)
    await dialog.getByRole('radio', { name: angle }).check()
    await dialog.getByLabel('参考用途').fill(purpose)
    await dialog.getByLabel('参考顺序').fill(String(order))
    await dialog.getByLabel('带入方案形象').check()
    if (label === '老年林渡') await dialog.getByLabel('复用形象').selectOption('new')
    if (reuse) await dialog.getByLabel('复用形象').selectOption(reuse)
    else await dialog.getByLabel('共同描述', { exact: true }).fill(role)
    return save('保存到本次出镜')
  }
  const first = await choose('青年林渡', '青衣', /右侧.*#2/, '递表', 1)
  const shared = first.shared_looks[0].id
  const both = await choose('老年林渡', '白衣', /正面/, '接表', 2)
  assert.equal(both.shared_looks.length, 2)
  const elder = both.shared_looks.find(row => row.name === '白衣')
  assert.notEqual(elder.id, shared)
  await button('方案选角').first().click()
  await page.getByRole('radio', { name: /江涛/ }).check()
  await save('确认方案选角')
  const left = await choose('递表者', '青衣', /右侧.*#2/, '手势', 1, shared)
  const initial = await choose('接表者', '青衣', /右侧.*#2/, '接表动作', 1, shared)
  await open('接表者')
  await dialog.getByLabel('参考用途').fill('表情')
  await dialog.getByLabel('参考顺序').fill('0')
  assert.ok(await button('保存到本次出镜').isDisabled())
  await dialog.getByLabel('参考顺序').fill('2')
  const right = await save('保存到本次出镜')
  assert.deepEqual(right.shared_looks, initial.shared_looks)
  const uses = plan => plan.production_objects.flatMap(obj => obj.uses)
  assert.deepEqual(uses(right).filter(row => row.participant_id !== 'right'), uses(left).filter(row => row.participant_id !== 'right'))
  for (const order of [0, 1.5, 2147483648]) {
    const result = await page.request.put(target, { headers: headers(), data: { ...body, revision: right.revision,
      look_photo: { ...body.look_photo, photo: { ...body.look_photo.photo, order } } } })
    assert.equal(result.status(), 422, await result.text())
    assert.deepEqual(await read(target), right)
  }
  await open('接表者')
  const repeated = await save('保存到本次出镜')
  assert.deepEqual(uses(repeated), uses(right))
  if (trace) {
    const url = studio + '/entities/character/' + young.character_id + '/looks'
    const other = (await read(url))[0].images.find(row => row.id !== young.id)
    await selectImage(send, url + '/' + young.look_id, young.id, 'primary')
    await selectImage(send, url + '/' + young.look_id, other.id, 'primary')
    assert.ok((await read(url))[0].images.find(row => row.id === other.id).is_primary)
  }
  await button('返回画布列表').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button(right.name).click()
  const plan = await read(target)
  assert.deepEqual(plan, repeated)
  assert.equal(plan.plan_cast[young.character_id].id, actor.id)
  assert.deepEqual(plan.shared_looks, both.shared_looks)
  assert.deepEqual(uses(plan).map(row => [row.participant_id, row.item_id]), [
    ['young', 'give'], ['old', 'take'], ['left', 'pass'], ['right', 'pass'], ['left', 'say'], ['left', 'again'],
  ])
  assert.deepEqual(uses(plan).slice(4).map(row => row.character_id), [young.character_id, young.character_id])
  assert.deepEqual(plan.structured_script.scenes[1].items.slice(1).map(row => row.text), ['收好。', '别弄丢了。'])
  const cases = [
    ['gate', 'young', 'give', young, '递表', 1, shared, /右侧.*#2/],
    ['gate', 'old', 'take', old, '接表', 2, elder.id, /正面/],
    ['mirror', 'left', 'pass', young, '手势', 1, shared, /右侧.*#2/],
    ['mirror', 'right', 'pass', young, '表情', 2, shared, /右侧.*#2/],
  ]
  for (const [scene_id, participant_id, item_id, member, purpose, order, lookId, angle] of cases) {
    const scene = script.scenes.find(row => row.id === scene_id)
    const person = scene.participants.find(row => row.id === participant_id)
    const actual = plan.structured_script.scenes.find(row => row.id === scene_id)
    const participant = actual.participants.find(row => row.id === participant_id)
    assert.deepEqual(participant, { ...participant, ...person })
    assert.equal(actual.items.find(row => row.id === item_id).text, scene.items.find(row => row.id === item_id).text)
    const use = uses(plan).find(row => row.participant_id === participant_id && row.item_id === item_id)
    assert.equal(use.character_id, member.character_id)
    assert.equal(use.look_id, lookId)
    const photo = { character_id: member.character_id, look_id: member.look_id, look_image_id: member.id, file_id: member.file_id, purpose, order }
    assert.deepEqual(use.look_photo, photo)
    const file = studio + '/files/' + member.file_id
    const locations = (await read(file)).plan_locations
    writeFileSync(output + '/' + member.file_id + '.json', JSON.stringify(locations))
    assert.equal(locations.length, member === young ? 3 : 1)
    const found = locations.find(row => row.participant_id === participant_id)
    assert.deepEqual(found, { ...found, ...photo, scene_id, participant_id, item_id, plan_id: plan.id })
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffers.get(member.id))
    await open(person.name)
    await dialog.getByRole('radio', { name: angle, checked: true }).waitFor()
    assert.equal(await dialog.getByLabel('参考用途').inputValue(), purpose)
    assert.equal(await dialog.getByLabel('参考顺序').inputValue(), String(order))
    if (trace && scene_id === 'mirror') {
      await dialog.getByLabel('参考用途').fill('暂存' + purpose)
      const entry = dialog.getByRole('button', { name: '查看选图依据' })
      if (participant_id === 'left') await entry.tap()
      else await entry.press('Enter')
      const details = page.getByRole('dialog', { name: /选图依据/ })
      await details.getByText(new RegExp(purpose + ' · 参考顺序 ' + order)).waitFor()
      assert.ok((await details.getByRole('img', { name: '当时选图' }).getAttribute('src')).includes(member.file_id))
      await details.getByRole('button', { name: '查看资料 · 青衣' }).click()
      await button('返回编辑').click()
      await page.screenshot({ path: output + '/trace-' + participant_id + '.png' })
      await details.getByRole('button', { name: '返回选图' }).click()
      await details.waitFor({ state: 'hidden' })
      assert.equal(await dialog.getByLabel('参考用途').inputValue(), '暂存' + purpose)
      await dialog.getByRole('radio', { name: angle, checked: true }).waitFor()
      await dialog.getByLabel('参考用途').fill(purpose)
      assert.deepEqual(await read(target), plan)
    }
    await dialog.getByLabel('参考顺序').scrollIntoViewIfNeeded()
    await page.waitForTimeout(500) // 截图前等待弹窗动画结束。
    await page.screenshot({ path: output + '/' + participant_id + '.png' })
    await dialog.getByRole('button', { name: /取.*消/ }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log({ plan: plan.id, actor: actor.id, shared, elder, revision: plan.revision })
}
try { await run() } catch (error) { log(['exception', error.stack]); throw error } finally {
  await Promise.all(tasks)
  try { writeFileSync(output + '/controls.json', await (await fetch(api + '/test/runtime-controls')).text()) }
  finally { await cleanup() }
}
