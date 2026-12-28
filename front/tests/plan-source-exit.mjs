import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export async function checkSourceExit({
  page, read, send, studio, controls, first, actors, roles, role, originalRole, local,
  library, one, two, image, buffer, url, button, output, count,
}) {
  const looks = id => roles + '/' + id + '/looks'
  const file = id => studio + '/files/' + id
  const actor = row => actors + '/' + row.id
  const remove = path => page.request.fetch(path, { method: 'DELETE' })
  const subject = (tenant, user, denied_projects = []) => send(controls, { subject: [tenant, user], denied_projects })
  const hidden = async path => assert.ok([403, 404].includes((await page.request.get(path)).status()), path)
  const omit = (row, ids) => ids.forEach(id => assert.ok(!JSON.stringify(row).includes(id), id))
  const intact = async id => {
    const path = file(id)
    assert.equal((await read(path)).deletion_status, null)
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
  }
  const [original, published, copied] = await Promise.all([local, library, one].map(image))
  const [work] = await read(looks(originalRole.id))
  const [member] = work.images
  const ref = { image_id: member.id, file_id: member.file_id }
  const peer = await send(roles, { id: crypto.randomUUID(), name: '少年替身', project_id: local.project_id })
  const borrowed = looks(peer.id) + '/borrowed'
  await send(borrowed, { ...ref, source_character_id: originalRole.id, look_id: work.id, purpose: '袖口' })
  const child = await send(looks(originalRole.id) + '/' + work.id + '/derive', {
    name: '替身工装', target_character_id: peer.id, request_id: crypto.randomUUID(), images: [ref],
  })
  assert.equal(child.derived_from.look_id, work.id)
  assert.equal(child.images[0].file_id, member.file_id)
  const verify = async () => {
    assert.deepEqual((await read(file(member.file_id))).asset_locations.map(row =>
      [row.asset_id, row.look_image_id, row.borrowed]).sort(),
    [[originalRole.id, member.id, false], [peer.id, member.id, true], [peer.id, child.images[0].id, false]].sort())
    assert.equal((await read(borrowed)).length, 1)
    assert.deepEqual(await read(looks(peer.id)), [child])
    assert.equal((await remove(file(member.file_id) + '?project_id=' + local.project_id)).status(), 409)
    await intact(member.file_id)
  }
  await verify()
  await subject('default', 'operator', [local.project_id])
  for (const path of [actor(local), looks(originalRole.id), borrowed, looks(peer.id),
    file(original.file_id), file(member.file_id)]) await hidden(path)
  await hidden(file(member.file_id) + '/download')
  omit(await read(actor(library)), [local.id, local.project_id, original.file_id])
  await intact(published.file_id)
  await intact(copied.file_id)
  await subject('default', 'admin')
  await verify()
  const review = (await read(actor(library) + '/removal')).review
  const removed = await remove(actor(library) + '?review=' + review)
  assert.equal(removed.status(), 200, await removed.text())
  await hidden(actor(library))
  for (const copy of [one, two]) {
    const current = await read(actor(copy))
    assert.equal(current.origin, 'library')
    assert.equal(current.source_id, null)
    omit(current, [library.id, published.file_id])
  }
  const historical = await read(file(published.file_id))
  assert.equal(historical.usage_status, 'unknown')
  assert.equal(historical.can_request_deletion, false)
  assert.deepEqual(historical.asset_locations, [])
  assert.equal((await remove(file(published.file_id))).status(), 409)
  await intact(published.file_id)
  await intact(original.file_id)
  await button('返回画布列表').click()
  await page.getByRole('dialog', { name: '拍摄准备' }).waitFor({ state: 'hidden' })
  const reopen = async selected => {
    await page.goto(url)
    await button(first.plan.name).click()
    await page.getByText('本方案演员 · ' + selected.name + ' · ' + selected.id, { exact: true }).waitFor()
  }
  await reopen(one)
  const claim = button('接管方案')
  await claim.or(button('方案选角').and(page.locator('button:enabled'))).first().waitFor()
  if (await claim.isVisible()) await claim.click()
  await button('方案选角').click()
  const modal = page.getByRole('dialog', { name: '选择本项目演员' })
  await modal.getByRole('radio', { name: new RegExp(two.id) }).check()
  omit(await modal.innerHTML(), [library.id, published.file_id])
  await page.screenshot({ path: output + '/choose.png' })
  const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target)
  await button('确认方案选角').click()
  const response = await saving
  assert.equal(response.status(), 200, await response.text())
  const receipt = (await response.json()).data
  assert.deepEqual(receipt, { ...first.plan, revision: first.plan.revision + 1, plan_cast: { [role]: { id: two.id, name: two.name } } })
  await button('返回画布列表').click()
  await page.getByRole('dialog', { name: '拍摄准备' }).waitFor({ state: 'hidden' })
  await reopen(two)
  assert.deepEqual(await read(first.target), receipt)
  await page.screenshot({ path: output + '/reopened.png' })
  for (const copy of [one, two]) {
    const id = (await image(copy)).file_id
    await intact(id)
    assert.equal((await remove(file(id) + '?project_id=' + copy.project_id)).status(), 409)
  }
  await checkLegacy({ page, send, read, studio, roles, looks, subject, file, intact, remove, hidden, omit, buffer, one, receipt })
  const after = await send(controls)
  assert.deepEqual(after.media_calls, [])
  assert.deepEqual(after.calls, [])
  assert.equal(after.analysis_calls.length, count)
}

// 公开写入不能建立异租户链接。仅在本轮独占的合成库模拟遗留成员，所有读删均走公开接口。
async function checkLegacy({ page, send, read, studio, roles, looks, subject, file, intact, remove, hidden, omit, buffer, one, receipt }) {
  const container = process.env.T52_MYSQL
  assert.match(container, /^jf52-run_\w{6}$/)
  assert.ok(process.env.CANVAS_BROWSER_DATABASE_URL.endsWith('/jellyfish_check_s05b_t52'))
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: one.project_id, file: { name: 'legacy.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(upload.ok(), await upload.text())
  const { id } = (await upload.json()).data
  const path = file(id)
  const catalog = studio + '/files?project_id=' + one.project_id + '&q=legacy'
  const unused = () => read(catalog + '&usage_status=unused')
  assert.deepEqual((await unused()).items.map(item => item.id), [id])
  const before = await read(path)
  assert.equal(before.deletion_project_id, one.project_id)
  await subject('other', 'admin')
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '隐藏项目', style: '真人都市' })
  const peer = await send(roles, { id: crypto.randomUUID(), name: '隐藏人物', project_id })
  const foreign = looks(peer.id)
  const result = await page.request.post(foreign, { multipart: {
    request_id: crypto.randomUUID(), name: '隐藏衣装', view_angle: 'FRONT', file: { name: 'other.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(result.ok(), await result.text())
  const [look] = await read(foreign)
  const [member] = look.images
  for (const key of [id, member.id, member.file_id]) assert.match(key, /^[a-f0-9-]{32,36}$/)
  const sql = `UPDATE character_look_images SET file_id='${id}' WHERE id='${member.id}' AND file_id='${member.file_id}'; SELECT ROW_COUNT();`
  const seed = statement => {
    const changed = execFileSync('docker', ['exec', container, 'mysql', '-uroot', 'jellyfish_check_s05b_t52', '-N', '-e', statement], { encoding: 'utf8' })
    console.log(statement, changed)
    assert.equal(changed.trim(), '1')
  }
  seed(sql)
  await hidden(path + '/download')
  assert.deepEqual(await read(foreign), [])
  // 反方向另建一件仅被旧方案引用的文件，避免成员保护掩盖 JSON 选图遗漏。
  const other = await page.request.post(studio + '/files/upload', { multipart: {
    project_id, file: { name: 'plan.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(other.ok(), await other.text())
  const planFile = (await other.json()).data.id
  assert.equal((await read(file(planFile))).deletion_project_id, project_id)
  assert.match(planFile, /^[a-f0-9]{32}$/)
  assert.match(receipt.id, /^[a-f0-9-]{36}$/)
  seed(`UPDATE shooting_plans SET direction=JSON_SET(direction,'$._actor_photos[0].file_id','${planFile}') WHERE id='${receipt.id}' AND JSON_LENGTH(direction,'$._actor_photos')=1; SELECT ROW_COUNT();`)
  const protectedPlan = await read(file(planFile))
  omit(protectedPlan, [receipt.id, one.id, one.project_id])
  assert.equal(protectedPlan.usage_status, 'unknown')
  assert.deepEqual(protectedPlan.plan_locations, [])
  assert.equal((await remove(file(planFile) + '?project_id=' + project_id)).status(), 409)
  await intact(planFile)
  await subject('default', 'admin')
  const info = await read(path)
  console.log('legacy', before.usage_status, info)
  const privateIds = [project_id, peer.id, look.id, member.id, peer.name, look.name]
  omit(info, privateIds)
  assert.equal((await unused()).pagination.total, 0)
  const listed = await read(catalog)
  omit(listed, privateIds)
  assert.deepEqual(listed.items.map(item => [item.id, item.usage_status]), [[id, 'unknown']])
  assert.equal(info.visible_usage_count, 0)
  assert.equal(info.usage_count, null)
  assert.equal(info.usage_status, 'unknown')
  assert.equal(info.deletion_project_id, null)
  for (const suffix of ['', '?project_id=' + one.project_id]) {
    const response = await remove(path + suffix)
    assert.equal(response.status(), 409)
    omit(await response.json(), privateIds)
    await intact(id)
  }
}
