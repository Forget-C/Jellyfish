import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t05\w*$/)
const text = '林渡看见十名警察，其中一人递照片。'
const identities = [{ unit: 1, excerpt: '林渡', name: '林渡', attributes: { kind: 'person' }, reason: '唯一人物' }]
const { api, studio, origin, device: newDevice, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's05b-group-', port: 31505, apiPort: 31605, env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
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
  const objects = ['警队', '递照片的警察', '守门警察'].map((name, i) => ({ id: 'o' + i, name, origin: 'manual' }))
  const participants = objects.map(({ id, name }, i) => ({ id: 'p' + i, object_id: id, name }))
  participants.push({ id: 'lin', name: '林渡', identity_id: lin.id })
  const script = { objects, scenes: [{ id: 'hall', participants, items: [
    { id: 'entry', kind: 'action', text: '十名警察入场，一人守门', participant_ids: ['p0', 'p2'] },
    { id: 'pass', kind: 'action', text: '递照片给林渡', participant_ids: ['p1', 'lin'] },
    { id: 'say', kind: 'dialogue', text: '你认识他吗', participant_ids: ['p1'],
      participation: { p1: { modes: ['present'], roles: ['speaker'] } } },
  ] }, { id: 'later', participants: [{ id: 'other', object_id: 'o1', name: '递照片的警察' }],
    items: [{ id: 'return', kind: 'action', text: '取回照片', participant_ids: ['other'] }] }] }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  const confirmed = await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  assert.equal(confirmed.structured_script.identity_basis.status, 'confirmed')
  const before = await send(controls)
  const role = crypto.randomUUID()
  await send(studio + '/entities/character', { id: role, project_id: 'canvas-project', name: '警员甲', description: '蓝帽' })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id)
  await button('新建拍摄方案').click()
  const read = storyboardRequests(await device()).send
  let target, edit_token
  const save = async label => {
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button(label).click()
    const response = await pending
    edit_token = response.request().postDataJSON().edit_token
    target ??= response.url()
    const plan = await read(target)
    assert.deepEqual((await response.json()).data, plan)
    console.log(label, chapter.id, plan.id, plan.revision)
    return plan
  }
  await button('第 1 场 · 警队用途').click()
  await page.getByLabel('群体总人数').fill('10')
  for (const name of ['递照片的警察', '守门警察']) await page.getByLabel('单列成员 · ' + name).check()
  const group = await save('保存用途')
  const [team] = group.object_designs
  assert.equal(team.total, 10)
  assert.equal(new Set(team.members).size, 2)
  await button('第 1 场 · 递照片的警察用途').click()
  await page.getByLabel('本场差异').fill('右手戴白手套')
  await save('保存用途')
  await button(/选用制作角色.*#2 递照片的警察/).first().click()
  await page.getByText('蓝帽', { exact: true }).click()
  let plan = await save('本场选用')
  const member = plan.production_objects.find(o => o.name === '递照片的警察')
  assert.ok(team.members.includes(member.id))
  assert.deepEqual(member.uses.filter(u => u.scene_id === 'hall').map(u => u.character_id), [role, role])
  assert.ok(!member.uses.find(u => u.scene_id === 'later').character_id)
  plan = await send(target, { edit_token, name: plan.name, revision: plan.revision, basis_version: plan.basis_version,
    direction: { performance: { p1: '压低声音' }, carry: [
      { source: 'pass', target: 'return', participant: 'other', subject: '照片去向', need: 'note', explanation: '照片留在林渡手里' },
    ] } }, 'PUT')
  assert.deepEqual(await read(target), plan)
  await page.reload()
  await button(plan.name).click()
  const review = page.getByRole('region', { name: '本场制作取舍' })
  for (const method of ['background', 'defer', 'combined', 'exclude']) {
    const preview = async phase => {
      await button('第 1 场 · 递照片的警察制作取舍').click()
      await review.getByRole('combobox', { name: '本次取舍' }).selectOption(method)
      await page.waitForFunction(node => node.getBoundingClientRect().width >= 600, await review.elementHandle())
      await review.screenshot({ animations: 'disabled', path: output + '/' + method + phase + '.png' })
      const note = await review.innerText()
      assert.match(note, /递照片的警察 · 待核对/)
      assert.ok(await button('保存制作取舍').isDisabled())
      for (const value of ['警队', '递照片给林渡', '你认识他吗', '连续性', '照片留在林渡手里', '压低声音', '右手戴白手套', '警员甲']) assert.ok(note.includes(value), note)
      await button('选用此方式').click()
    }
    await preview('cancel')
    await button('退出核对').click()
    assert.deepEqual(await read(target), plan)
    await preview('confirm')
    const previous = structuredClone(plan)
    plan = await save('保存制作取舍')
    previous.revision++
    previous.object_designs.find(d => d.object_id === member.id).choice = { method, part_of: null }
    assert.deepEqual(plan, previous)
    await review.waitFor({ state: 'hidden' })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await button(plan.name).click()
  const region = page.getByRole('region', { name: '制作对象', exact: true })
  await button('第 1 场 · 递照片的警察制作取舍').waitFor()
  await region.screenshot({ animations: 'disabled', path: output + '/reopened.png' })
  const reopened = await region.innerText()
  assert.match(reopened, /共 10 人，单列 2 人，其余 8 人/)
  assert.match(reopened, /人工选择 · 本方案不出镜/)
  assert.ok(await button(/选用制作角色.*第 1 场.*递照片的警察/).first().isDisabled())
  assert.ok(await button(/选用制作角色.*第 2 场.*递照片的警察/).isEnabled())
  assert.ok(await button(/选用制作角色.*守门警察/).isEnabled())
  assert.deepEqual(await read(target), plan)
  assert.deepEqual((await read(path)).structured_script, confirmed.structured_script)
  const after = await send(controls)
  for (const key of ['analysis_calls', 'media_calls', 'direction_calls']) assert.deepEqual(after[key], before[key])
  console.log('PASS', role, member.id)
} catch (error) {
  log(['exception', error.stack])
  throw error
} finally {
  await Promise.allSettled(tasks)
  await cleanup()
}
