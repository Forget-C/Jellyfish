import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t(?:14|15|44|52|55)\w*$/)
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
  prefix: 's05b-cast-', port: Number(process.env.CAST_PORT || 31214), apiPort: Number(process.env.CAST_PORT || 31214) + 100,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
const recover = process.argv.includes('--recover-cast')
const exitSource = process.argv.includes('--source-exit')
const { device, tasks, log } = recordLookTrace(newDevice, output, true)
async function run() {
  const page = await device({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(30000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const read = storyboardRequests(await device()).send
  const button = name => page.getByRole('button', { name, exact: true })
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '项目甲', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, {
    id: crypto.randomUUID(), name: '江涛', project_id: project.id,
    hair: '短发', age_appearance: '青年', supplementary_info: '左手', build: '高挑',
  })
  const image = async actor => (await read(actors + '/' + actor.id + '/images')).items.find(row => row.file_id)
  const portrait = await device()
  await portrait.setContent('<body style="background:gold">Portrait</body>')
  const buffer = await portrait.screenshot({ clip: { x: 0, y: 0, width: 180, height: 100 } })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(local.name).click()
  const chooser = page.waitForEvent('filechooser')
  await button('上传档案照').click()
  await (await chooser).setFiles({ name: 'portrait.png', mimeType: 'image/png', buffer })
  await page.getByRole('dialog').filter({ has: button('确认加入档案') }).last().getByText('正面', { exact: true }).click()
  const submit = async (label, suffix, method = 'POST') => {
    const pending = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === method)
    await button(label).click()
    const result = await pending
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data
  }
  await submit('确认加入档案', '/images')
  const originalRole = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '少年', default_actor_id: local.id,
  })
  const costume = await page.request.post(studio + '/entities/character/' + originalRole.id + '/looks', { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: { name: 'costume.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(costume.ok(), await costume.text())
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '进入资产库' }).click()
  await page.getByText('将复制 1 张档案照').waitFor()
  const library = await submit('确认入库', '/publish-to-library')
  const source = await image(library)
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '项目乙', style: '真人都市' })
  const destination = origin + '/projects/' + project_id
  const create = (name, id = project_id) => send(actors, { id: crypto.randomUUID(), project_id: id, name })
  const twin = await create('江涛')
  const usual = await create('张晨')
  const role = crypto.randomUUID()
  const roles = studio + '/entities/character'
  await send(roles, { id: role, project_id, name: '青年林渡', default_actor_id: usual.id })
  await page.goto(destination + '?tab=chapters')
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
    }],
  } }, 'PATCH')
  if (adopted.structured_script.identity_basis.status !== 'confirmed') {
    await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  }
  const count = (await send(controls)).analysis_calls.length
  const url = destination + '?tab=chapters&canvases=' + chapter.id
  async function prepare(name) {
    await page.goto(url)
    await button('新建拍摄方案').click()
    if (!recover) await page.getByRole('textbox', { name: '方案名称' }).fill(name)
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button('保存方案').click()
    const target = (await saved).url()
    await button(/选用制作角色.*林渡/).first().click({ timeout: 5000 })
    await page.getByRole('dialog').getByRole('radio').check()
    const selected = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === target)
    await button('本场选用').click()
    const result = await selected
    const plan = (await result.json()).data
    assert.deepEqual(await read(target), plan)
    return { target, plan }
  }
  const first = await prepare('甲方案')
  const drawer = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  const open = async () => {
    await button('方案选角').click()
    await button('从资产库导入演员').click({ timeout: 5000 })
    await button('选择江涛').click()
    await drawer.getByText(library.id, { exact: true }).waitFor()
  }
  const snapshot = () => Promise.all([roles + '?project_id=' + project_id, roles + '/' + role + '/looks',
    studio + '/projects/' + project_id + '/story-identities', roles + '/' + originalRole.id + '/looks',
    roles + '/' + originalRole.id, path].map(url => read(url)))
  const before = await snapshot()
  if (recover) {
    const { recoverCast } = await import('./recoverCast.mjs')
    await recoverCast({ page, button, open, drawer, first, actors, roles, role, twin, usual, project_id,
      destination, url, send, read, library, buffer, studio, output, log }).catch(async error => {
      log(['body', await page.locator('body').innerText()])
      await page.screenshot({ path: output + '/failure.png' })
      throw error
    })
    const after = await send(controls)
    assert.deepEqual(after.media_calls, [])
    assert.deepEqual(after.calls, [])
    assert.equal(after.analysis_calls.length, count)
    return
  }
  await open()
  await drawer.getByText('将复制 1 张档案照').waitFor()
  const copyName = drawer.getByRole('textbox', { name: '副本名称', exact: true })
  await button('查看同名演员').click()
  assert.equal(await copyName.inputValue(), '江涛（2）')
  assert.equal(await button('再次导入').count(), 0)
  await drawer.getByText(twin.id, { exact: true }).waitFor()
  const preview = drawer.getByAltText('来源图片 ' + source.id)
  await preview.evaluate(img => img.decode())
  await preview.click()
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  assert.deepEqual(await read(first.target), first.plan)
  await page.screenshot({ path: output + '/unrelated.png' })
  await drawer.getByRole('button', { name: '返回', exact: true }).click()
  await button('放弃修改并离开').click()
  await drawer.waitFor({ state: 'hidden' })
  const copies = () => read(actors + '?project_id=' + project_id + '&imported_actor_id=' + library.id)
  assert.equal((await copies()).pagination.total, 0)
  await send(actors + '/' + twin.id, { name: '无关演员', expected_settings: { name: twin.name } }, 'PATCH')
  await open()
  await drawer.getByText('将复制 1 张档案照').waitFor()
  const firstImport = page.waitForRequest(r => r.url().endsWith('/actor/image-source') && r.method() === 'POST')
  const one = await submit('仅导入', '/actor/image-source')
  await drawer.waitFor({ state: 'hidden' })
  assert.deepEqual(await read(first.target), first.plan)
  assert.deepEqual([local.name, library.name, one.name], ['江涛', '江涛', '江涛'])
  const request = (await firstImport).postDataJSON()
  assert.equal((await send(actors + '/image-source', request)).id, one.id)
  for (const data of [{ ...request, name: '改名重放' }, { ...request, name: one.name, reimport_actor: true, id: crypto.randomUUID() }]) {
    assert.equal((await page.request.post(actors + '/image-source', { data })).status(), 409)
  }
  assert.equal((await copies()).pagination.total, 1)
  const direct = page.getByRole('dialog', { name: /^选用档案照/ })
  await button(/^选用档案照 · .*林渡/).first().click()
  await direct.getByPlaceholder('搜索演员').fill('江涛')
  await direct.getByRole('radio', { name: new RegExp(one.id) }).check()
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
  assert.equal(used.actor_photo.file_id, (await image(one)).file_id)
  await open()
  await button('再次导入').click()
  await drawer.getByText('将复制 1 张档案照').waitFor()
  const savedPlan = () => page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target)
  const verify = async (pending, actor) => {
    const receipt = (await (await pending).json()).data
    assert.deepEqual(receipt, { ...first.plan, revision: first.plan.revision + 1, plan_cast: { [role]: { id: actor.id, name: actor.name } } })
    assert.deepEqual(await read(first.target), receipt)
    first.plan = receipt
    console.log(JSON.stringify({ plan: receipt.id, revision: receipt.revision, cast: receipt.plan_cast }))
    await drawer.waitFor({ state: 'hidden' })
  }
  await button('查看同名演员').waitFor()
  assert.equal(await copyName.inputValue(), '江涛（2）')
  if (process.argv.includes('--race-name')) {
    const { readdirSync } = await import('node:fs')
    const files = () => readdirSync(output + '/media', { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile()).map(entry => entry.parentPath + '/' + entry.name).sort()
    const initial = files()
    log(['before', initial])
    const name = await copyName.inputValue()
    const attempts = [crypto.randomUUID(), crypto.randomUUID()].map(id => ({ ...request, id, name, reimport_actor: true }))
    const results = await Promise.all(attempts.map(data => page.request.post(actors + '/image-source', { data })))
    assert.deepEqual(results.map(r => r.status()).sort(), [201, 409])
    const winner = attempts[results.findIndex(r => r.ok())]
    assert.equal((await send(actors + '/image-source', winner)).id, winner.id)
    const occupied = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
    await button('导入并选用').click()
    assert.equal((await occupied).status(), 409)
    await button('使用建议名称').waitFor()
    assert.equal(await copyName.inputValue(), name)
    await page.screenshot({ path: output + '/race.png' })
    const saved = await copies()
    assert.equal(saved.pagination.total, 2)
    assert.deepEqual(saved.items.filter(a => a.name === name).map(a => a.id), [winner.id])
    const photos = (await read(actors + '/' + winner.id + '/images')).items.filter(row => row.file_id)
    assert.equal(photos.length, 1)
    const [{ id, file_id }] = photos
    const file = studio + '/files/' + file_id
    assert.ok((await read(file)).asset_locations.some(row => row.asset_id === winner.id && row.image_id === id))
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
    const final = files()
    log(['after', final])
    assert.equal(final.length, initial.length + 1)
    assert.ok(initial.every(path => final.includes(path)))
    assert.ok(final.some(path => path.includes(file_id) && !initial.includes(path)))
    assert.deepEqual(await read(first.target), first.plan)
    const after = await send(controls)
    assert.deepEqual(after.media_calls, [])
    assert.deepEqual(after.calls, [])
    assert.equal(after.analysis_calls.length, count)
    console.log({ winner: winner.id, name, id, file_id })
    return
  }
  await create('江涛（2）')
  const occupied = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
  await button('导入并选用').click()
  assert.equal((await occupied).status(), 409)
  await button('使用建议名称').waitFor()
  assert.equal(await copyName.inputValue(), '江涛（2）')
  assert.equal((await copies()).pagination.total, 1)
  assert.deepEqual(await read(first.target), first.plan)
  await copyName.fill('江涛替身')
  const savedCast = savedPlan()
  const two = await submit('导入并选用', '/actor/image-source')
  assert.equal(two.name, '江涛替身')
  await verify(savedCast, two)
  await open()
  const radio = actor => drawer.getByRole('radio', { name: '复用' + actor.name, exact: true })
  await radio(two).waitFor()
  assert.equal(await drawer.getByRole('radio').count(), 2)
  assert.ok(await button('选用项目演员').isDisabled())
  await radio(one).check()
  const checkVisible = async () => {
    await drawer.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))))
    await radio(one).evaluate(input => input.closest('label').scrollIntoView({ block: 'center' }))
    assert.ok(await radio(one).evaluate(input => {
      const bounds = input.getBoundingClientRect()
      return input.closest('label').contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2))
    }))
    assert.ok(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth))
  }
  await checkVisible()
  assert.ok(await button('选用项目演员').isEnabled())
  await page.screenshot({ path: output + '/copies.png' })
  const reused = savedPlan()
  await button('选用项目演员').click()
  await verify(reused, one)
  const ids = new Set(), files = new Set()
  for (const actor of [local, library, one, two]) {
    const member = await image(actor)
    const fresh = await read(actors + '/' + actor.id)
    assert.equal(fresh.hair, '短发')
    if ([one, two].includes(actor)) {
      assert.equal(fresh.project_id, project_id)
      assert.equal(fresh.source_id, library.id)
    }
    assert.equal(member.view_angle, 'FRONT')
    ids.add(member.id)
    files.add(member.file_id)
    const file = studio + '/files/' + member.file_id
    const locations = (await read(file)).asset_locations
    assert.ok(locations.some(row => row.asset_id === actor.id && row.image_id === member.id && row.project_id === actor.project_id), JSON.stringify(locations))
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
    console.log(JSON.stringify({ actor: actor.id, project: actor.project_id, source: fresh.source_id, member: member.id, file: member.file_id }))
  }
  assert.equal(ids.size, 4)
  assert.equal((await read(actors + '/' + library.id)).source_id, local.id)
  assert.equal(files.size, 4)
  if (exitSource) {
    const { checkSourceExit } = await import('./plan-source-exit.mjs')
    return checkSourceExit({ page, read, send, studio, controls, first, actors, roles, role, originalRole, local,
      library, one, two, image, buffer, url, button, output, count })
  }
  if (process.argv.includes('--source-remake')) {
    const { checkSourceRemake } = await import('./plan-source-remake.mjs')
    const looks = roles + '/' + role + '/looks'
    const photo = { file: (await image(one)).file_id }
    console.log({ twin: twin.id, selected: one.id })
    return checkSourceRemake({ page, api, studio, read, send, device, output, button, first, role, usual, candidate: one, looks, controls, photo, url, actors: [local, library, one, two, twin] })
  }
  const unchanged = await copies()
  assert.equal(unchanged.pagination.total, 2)
  await send(actors + '/' + library.id, { hair: '白发', expected_settings: { hair: '短发' } }, 'PATCH')
  assert.equal((await read(actors + '/' + library.id)).hair, '白发')
  await button('返回画布列表').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(url)
  await button(first.plan.name).click()
  await page.getByText('本方案演员 · 江涛 · ' + one.id, { exact: true }).waitFor()
  await open()
  await radio(one).waitFor()
  await checkVisible()
  await page.screenshot({ path: output + '/mobile.png' })
  assert.deepEqual(await copies(), unchanged)
  assert.deepEqual(await read(first.target), first.plan)
  assert.deepEqual(await snapshot(), before)
  const after = await send(controls)
  assert.deepEqual(after.media_calls, [])
  assert.deepEqual(after.calls, [])
  assert.equal(after.analysis_calls.length, count)
  console.log(JSON.stringify({ project_id, role, twin: twin.id, default: usual.id, analysis: count, media: 0, calls: 0 }))
}
try { await run() } catch (error) {
  log(['exception', error.stack])
  throw error
} finally {
  try { await Promise.all(tasks) } finally { await cleanup() }
}
