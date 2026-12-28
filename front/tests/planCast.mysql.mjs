import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t(?:12|31|34|35|36|37|38|39|40|42|43|44|55)\w*$/)
const recover = process.argv.includes('--recover-outputs')
const stop = process.argv.includes('--stop-look')
const late = process.argv.includes('--late-look')
if (late) assert.ok(['switch', 'cast', 'select', 'takeover', 'member'].includes(process.env.LATE_CASE))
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
const { api, studio, origin, device: newDevice, cleanup, output } = await storyRuntime({
  prefix: 's05b-cast-', port: Number(process.env.CAST_PORT || 31212), apiPort: Number(process.env.CAST_PORT || 31212) + 100,
  env: { ...recover && { RECORD_IMAGE_DIGEST: '1', LOOK_ANGLE_FIXTURE: '1' }, PORTRAIT_TEST_BILLING: recover || late || stop || process.argv.includes('--replay') ? '1' : '0', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
const { device, tasks, log } = recordLookTrace(newDevice, output, process.argv.includes('--trace'))
async function run() {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(30000)
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const read = storyboardRequests(await device()).send
  const button = name => page.getByRole('button', { name, exact: true })
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '潮汐', style: '真人都市' })
  const project = origin + '/projects/' + project_id
  await page.goto(project + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const { submit } = appearanceSelection({ page, api, studio, send, button })
  const [photo] = await submit('青年短发，眉尾有痣', [])
  const received = await send(controls)
  console.log(JSON.stringify(received.media_calls.map(row => row.body)))
  assert.equal(received.media_calls.length, 1)
  await button('选用这张图片').click()
  await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
  await page.getByRole('combobox', { name: '档案照视角' }).click()
  await page.locator('.ant-select-item-option').getByText('正面', { exact: true }).click()
  const creating = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
  await button('确认创建演员').click()
  const candidate = (await (await creating).json()).data
  const actors = studio + '/entities/actor'
  assert.equal((await read(actors + '/' + candidate.id + '/images')).items[0].file_id, photo.file)
  const create = (name, id = project_id) => send(actors, { id: crypto.randomUUID(), project_id: id, name })
  await assert.rejects(create(' 江涛 '), /409/)
  const twin = await create('江涛（2）')
  assert.notEqual(twin.id, candidate.id)
  const library = await create('江涛', null)
  await assert.rejects(create('江涛', null), /409/)
  const usual = await create('张晨')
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
    objects: [{ id: 'lin', name: '林渡', origin: 'manual' }],
    scenes: [{
      id: 'home', participants: [{ id: 'young', object_id: 'lin', name: '林渡' }, { id: 'old', name: '老年林渡', identity_id: lin.id, role_id: lin.roles[1].id }],
      items: [{ id: 'return', kind: 'action', text: '林渡回来了。', participant_ids: ['young', 'old'] }],
    }, ...late ? [{
      id: 'away', participants: [{ id: 'visitor', object_id: 'lin', name: '林渡' }],
      items: [{ id: 'leave', kind: 'action', text: '林渡转身。', participant_ids: ['visitor'] }],
    }] : []],
  } }, 'PATCH')
  if (adopted.structured_script.identity_basis.status !== 'confirmed') {
    await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  }
  const other = crypto.randomUUID()
  await send(studio + '/projects', { id: other, name: '异地', style: '真人都市' })
  const foreign = await create('江涛', other)
  for (let i = 0; i < 7; i++) await create('试镜' + i)
  const looks = roles + '/' + role + '/looks'
  const portrait = await device()
  await portrait.setContent('<body style="background:gold">Costume</body>')
  const buffer = await portrait.screenshot({ clip: { x: 0, y: 0, width: 180, height: 100 } })
  const upload = await page.request.post(looks + '/uploads', { multipart: {
    file: { name: 'trial.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(upload.ok(), await upload.text())
  const look = await send(looks + '/confirm-uploads', { name: '试妆', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  const snapshot = () => Promise.all([roles + '/' + role, looks, api + '/api/v1/film/tasks/' + photo.task + '/result',
    actors + '/' + candidate.id + '/images'].map(endpoint => read(endpoint)))
  const count = (await send(controls)).analysis_calls.length
  const url = project + '?tab=chapters&canvases=' + chapter.id
  const replay = process.argv.includes('--replay')
    ? (await import('./operationReplay.mjs')).operationReplay({ page, button, url, read, log, output }) : null
  async function prepare(name) {
    await page.goto(url)
    await button('新建拍摄方案').click()
    let target
    if (replay) target = await replay.create()
    else {
      await page.getByRole('textbox', { name: '方案名称' }).fill(name)
      const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
      await button('保存方案').click()
      target = (await saved).url()
    }
    await button(/选用制作角色.*林渡/).first().click({ timeout: 5000 })
    await page.getByRole('dialog').getByRole('radio').check()
    const selected = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === target)
    await button('本场选用').click()
    const result = await selected
    const plan = (await result.json()).data
    assert.deepEqual(await read(target), plan)
    return { target, plan, request: result.request().postDataJSON() }
  }
  const first = await prepare('甲方案')
  const direct = page.getByRole('dialog', { name: /^选用档案照/ })
  await button(/^选用档案照 · .*林渡/).first().click()
  await direct.getByPlaceholder('搜索演员').fill('江涛')
  await direct.getByRole('radio', { name: new RegExp(candidate.id) }).check()
  await direct.getByRole('radio', { name: /档案照 #/ }).check()
  await direct.getByLabel('参考用途').fill('借图试妆')
  const borrowed = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target)
  await button('保存到本次出镜').click()
  first.plan = (await (await borrowed).json()).data
  await direct.waitFor({ state: 'hidden' })
  assert.deepEqual(await read(first.target), first.plan)
  assert.equal(first.plan.plan_cast, undefined)
  const used = first.plan.production_objects.flatMap(o => o.uses).find(u => u.actor_photo)
  assert.equal(used.character_id, role)
  assert.equal(used.actor_photo.file_id, photo.file)
  const before = await snapshot()
  console.log({ candidate: candidate.id, twin: twin.id })
  const modal = page.getByRole('dialog', { name: '选择本项目演员' })
  const choice = actor => modal.getByRole('radio', { name: new RegExp(actor.id) })
  const open = async () => {
    await button('方案选角').click({ timeout: 5000 })
    await modal.getByText('项目默认演员 · 张晨 · ' + usual.id, { exact: true }).waitFor()
  }
  const search = async (otherActor = twin) => {
    await modal.getByPlaceholder('搜索演员').fill('江涛')
    await choice(candidate).waitFor()
    await choice(otherActor).waitFor()
    assert.equal(await modal.getByRole('radio', { name: /江涛/ }).count(), 2)
  }
  await open()
  await modal.getByRole('combobox').selectOption('library')
  await modal.getByText('没有可选演员').waitFor()
  await modal.getByRole('combobox').selectOption('created')
  await modal.locator('.ant-pagination-next').click()
  await modal.getByRole('radio').first().waitFor()
  await search()
  await modal.locator('img[src*="' + photo.file + '"]').locator('..').click()
  await page.locator('.ant-image-preview-img[src*="' + photo.file + '"]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  await modal.locator('div.flex').filter({ has: page.getByRole('radio', { name: new RegExp(candidate.id) }) }).getByRole('button', { name: '查看档案' }).click()
  const profile = page.getByRole('dialog', { name: '演员档案 · 江涛' })
  await profile.locator('img[src*="' + photo.file + '"]').waitFor()
  await profile.locator('button.ant-modal-close').focus()
  await page.screenshot({ path: output + '/profile.png' })
  await page.keyboard.press('Escape')
  await profile.waitFor({ state: 'hidden' })
  await choice(twin).check()
  await modal.getByRole('button', { name: /取.*消/ }).click()
  assert.deepEqual(await read(first.target), first.plan)

  const cast = async (row, actor) => {
    await open()
    if (actor) {
      await search(actor.id === candidate.id ? twin : actor)
      await choice(actor).check()
    } else {
      await modal.getByRole('radio', { name: '解除选角' }).check()
      await modal.getByText('解除后本方案暂不选角。').waitFor()
    }
    const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === row.target)
    await button(actor ? '确认方案选角' : '确认解除选角').click()
    const response = await saving
    assert.equal(response.status(), 200, await response.text())
    const receipt = (await response.json()).data
    const expected = { ...row.plan, revision: row.plan.revision + 1 }
    if (actor) expected.plan_cast = { [role]: { id: actor.id, name: actor.name } }
    else delete expected.plan_cast
    assert.deepEqual(receipt, expected)
    assert.deepEqual(await read(row.target), expected)
    row.plan = receipt
    row.request = response.request().postDataJSON()
    await modal.waitFor({ state: 'hidden' })
    console.log(JSON.stringify({ plan: receipt.id, revision: receipt.revision, cast: receipt.plan_cast ?? null }))
  }
  if (process.argv.includes('--edit-look')) {
    const { checkEdit } = await import('./plan-edit-look.mjs')
    return checkEdit({ page, api, studio, read, send, device, output, button, first, role, usual, candidate, looks, controls, url, prepare })
  }
  if (process.argv.includes('--remake-look')) {
    const { checkRemake } = await import('./plan-remake-look.mjs')
    try {
      await checkRemake({ page, api, studio, read, send, device, output, button, first, role, usual, candidate, looks, controls, photo, url, cast, foreign })
    } catch (error) {
      console.error(error, await page.locator('body').innerText())
      await page.screenshot({ path: output + '/failed.png' })
      throw error
    }
    return
  }
  const race = process.argv.includes('--race-look')
  if (late || race || process.argv.includes('--append-look')) {
    const { checkAppend } = await import('./plan-append-look.mjs')
    try {
      if (late) await cast(first, candidate)
      await checkAppend({ race, twin, late, page, api, studio, read, send, device, output, button, first, role, usual, candidate, looks, controls, photo, url })
    } catch (error) {
      console.log(await page.locator('body').innerText())
      await page.screenshot({ path: output + '/failed.png' })
      throw error
    }
    return
  }
  await cast(first, candidate)
  if (process.argv.includes('--source-remake')) {
    const { checkSourceRemake } = await import('./plan-source-remake.mjs')
    return checkSourceRemake({ page, api, studio, read, send, device, output, button, first, role, usual, candidate, looks, controls, photo, url, actors: [candidate, twin] })
  }
  if (recover || stop || process.argv.includes('--generate-look')) {
    const { checkGeneration } = await import('./plan-generate-look.mjs')
    try {
      await checkGeneration({ recover, replay, stop, url, project_id, page, api, studio, read, send, device, project, output, button, first, role, usual, candidate, looks, controls })
    } catch (error) {
      console.log(await page.locator('body').innerText())
      await page.screenshot({ path: output + '/failed.png' })
      throw error
    }
    return
  }
  const reject = async (patch, status) => {
    const response = await page.request.put(first.target, { headers: headers(), data: {
      ...first.request, revision: first.plan.revision,
      plan_cast: { ...first.request.plan_cast, actor_id: twin.id, expected_actor_id: candidate.id, ...patch },
    } })
    assert.equal(response.status(), status, await response.text())
    assert.deepEqual(await read(first.target), first.plan)
  }
  await reject({ actor_id: foreign.id }, 422)
  await reject({ actor_id: library.id }, 422)
  await reject({ expected_actor_id: null }, 409)
  await reject({ expected_default_actor_id: null }, 409)
  await cast(first, twin)
  await cast(first, null)
  await cast(first, candidate)
  const leave = async () => {
    await button('返回画布列表').click()
    await page.getByRole('dialog', { name: '拍摄准备' }).waitFor({ state: 'hidden' })
  }
  await leave()
  const second = await prepare('乙方案')
  await cast(second, twin)
  assert.notEqual(first.plan.id, second.plan.id)
  await leave()
  // 选角回执保留当时名称，重开后的列表用当前名称按编号标记实际人选。
  const rename = name => send(actors + '/' + twin.id, { name, expected_settings: { name: twin.name } }, 'PATCH')
  await assert.rejects(rename(candidate.name), /409/)
  assert.equal((await read(actors + '/' + twin.id)).name, twin.name)
  const renamed = await rename('江涛乙')
  assert.equal(renamed.id, twin.id)
  assert.equal(renamed.name, '江涛乙')
  for (const [row, actor, width] of [[first, candidate, 1440], [second, twin, 390]]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(url)
    await button(row.plan.name).click()
    await page.getByText('本方案演员 · ' + actor.name + ' · ' + actor.id, { exact: true }).waitFor()
    await open()
    await search()
    const current = actor.id === twin.id ? renamed : candidate
    const selected = page.getByRole('radio', { name: current.name + ' · ' + current.id, exact: true })
    await modal.locator('div.flex').filter({ has: selected }).getByText('当前选角', { exact: true }).waitFor()
    assert.equal(await modal.evaluate(node => node.scrollWidth <= node.clientWidth), true)
    await page.screenshot({ path: output + '/reopen-' + width + '.png' })
    await modal.getByRole('button', { name: /取.*消/ }).click()
    assert.deepEqual(await read(row.target), row.plan)
    await leave()
  }
  assert.deepEqual(await snapshot(), before)
  const removed = actors + '/' + twin.id
  const review = await read(removed + '/removal')
  await send(removed + '?review=' + review.review, undefined, 'DELETE')
  const replacement = await create(renamed.name)
  assert.notEqual(replacement.id, twin.id)
  const invalid = await read(second.target)
  assert.deepEqual(invalid.plan_cast[role], { id: twin.id, name: twin.name, unavailable: true })
  await page.goto(url)
  await button(second.plan.name).click()
  await page.getByText('本方案演员 · 选角失效，请重新选择 · ' + twin.name + ' · ' + twin.id, { exact: true }).waitFor()
  await page.screenshot({ path: output + '/unavailable.png' })
  second.plan = invalid
  await cast(second, replacement)
  assert.deepEqual(await read(first.target), first.plan)
  const after = await send(controls)
  assert.deepEqual(after.media_calls, received.media_calls)
  assert.deepEqual(after.calls, received.calls)
  assert.equal(after.analysis_calls.length, count)
  console.log(JSON.stringify({ project_id, role, photo, usual: usual.id, candidate: candidate.id, twin: twin.id, look: look.id }))
}
try { await run() } catch (e) { log(['exception', e.stack]); throw e } finally {
  await Promise.all(tasks)
  try { console.log(JSON.stringify(await (await fetch(api + '/test/runtime-controls')).json())) }
  finally { await cleanup() }
}
