import assert from 'node:assert/strict'

export async function recoverCast({ page, button, open, drawer, first, actors, roles, role, twin, usual,
  project_id, destination, url, send, read, library, buffer, studio, output, log }) {
  const character = roles + '/' + role
  const copies = async () => (await read(actors + '?project_id=' + project_id + '&imported_actor_id=' + library.id)).items
  await open()
  await drawer.getByText('将复制 1 张档案照').waitFor()
  await send(character + '/default-actor', {
    expected_actor_id: usual.id, actor_id: twin.id, request_id: crypto.randomUUID(),
  }, 'PUT')
  const endpoint = new URL(actors).pathname + '/image-source'
  const apply = button('导入并选用')
  const copyName = drawer.getByRole('textbox', { name: '副本名称', exact: true })
  assert.equal(await copyName.inputValue(), '江涛（2）')
  await send(actors + '/' + usual.id, { name: '江涛（2）', expected_settings: { name: usual.name } }, 'PATCH')
  const conflict = page.waitForResponse(r => r.url().endsWith(endpoint))
  await apply.click()
  assert.equal((await conflict).status(), 409)
  await button('使用建议名称').waitFor()
  assert.equal(await copyName.inputValue(), '江涛（2）')
  await drawer.getByText('将复制 1 张档案照').waitFor()
  assert.deepEqual(await copies(), [])
  assert.deepEqual(await read(first.target), first.plan)
  await page.screenshot({ path: output + '/conflict.png' })
  await copyName.fill('江涛替身')

  // 只丢弃后端已成功写入的首次导入回执。
  await page.route('**' + endpoint, async route => {
    const result = await route.fetch()
    log(['lost', result.url(), result.status(), (await result.body()).toString('base64')])
    assert.ok(result.ok())
    await route.abort('connectionreset')
  }, { times: 1 })
  const lost = page.waitForEvent('requestfailed', r => r.url().endsWith(endpoint))
  await apply.click()
  const request = (await lost).postDataJSON()
  assert.deepEqual((await copies()).map(a => a.id), [request.id])
  const saved = page.waitForResponse(r => r.url().endsWith(endpoint))
  const rejected = page.waitForResponse(r => r.url() === first.target && r.request().method() === 'PUT')
  await apply.dblclick()
  const response = await saved
  assert.deepEqual(response.request().postDataJSON(), request)
  assert.ok(response.ok(), await response.text())
  const imported = (await response.json()).data
  assert.equal(imported.id, request.id)
  assert.equal(imported.name, '江涛替身')
  if (process.argv.includes('--replay')) {
    const changed = await page.request.post(response.url(), { data: { ...request, name: '改名重放' } })
    assert.equal(changed.status(), 409, await changed.text())
  }
  assert.equal((await rejected).status(), 409)
  assert.deepEqual(await read(first.target), first.plan)
  assert.equal((await read(character)).default_actor_id, twin.id)
  await page.screenshot({ path: output + '/partial.png' })
  await drawer.getByText(new RegExp(imported.id)).waitFor({ timeout: 3500 })
  await drawer.getByText(/指定尚未确认/).waitFor()
  await drawer.getByText('返回方案核对', { exact: true }).click({ timeout: 5000 })
  await drawer.waitFor({ state: 'hidden' })
  assert.deepEqual(await read(first.target), first.plan)
  await send(actors + '/' + imported.id, { name: '江涛青年版', expected_settings: { name: imported.name } }, 'PATCH')
  const copy = await read(actors + '/' + imported.id)
  assert.equal(copy.name, '江涛青年版')
  await button('返回画布列表').click()
  await page.goto(url)
  await button(first.plan.name).click()
  await page.getByText('项目默认演员 · 江涛 · ' + twin.id, { exact: true }).waitFor()
  await open()
  await drawer.getByText(copy.id, { exact: true }).waitFor()
  await drawer.getByRole('radio', { name: '复用' + copy.name, exact: true }).check()
  const savedCast = page.waitForResponse(r => r.url() === first.target && r.request().method() === 'PUT')
  await button('选用项目演员').dblclick()
  const receipt = (await (await savedCast).json()).data
  assert.deepEqual(receipt, { ...first.plan, revision: first.plan.revision + 1, plan_cast: { [role]: { id: copy.id, name: copy.name } } })
  await drawer.waitFor({ state: 'hidden' })
  await button('返回画布列表').click()
  await page.goto(url)
  await button(first.plan.name).click()
  await page.getByText('本方案演员 · ' + copy.name + ' · ' + copy.id, { exact: true }).waitFor()
  assert.deepEqual(await read(first.target), receipt)
  assert.deepEqual((await copies()).map(a => a.id), [copy.id])
  const photos = (await read(actors + '/' + copy.id + '/images')).items.filter(row => row.file_id)
  assert.equal(photos.length, 1)
  const file = studio + '/files/' + photos[0].file_id
  assert.ok((await read(file)).asset_locations.some(row => row.asset_id === copy.id && row.image_id === photos[0].id))
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
  await page.screenshot({ path: output + '/recovered.png' })
  console.log({ role, default: twin.id, copy: copy.id, plan: receipt.id, file })

  if (process.argv.includes('--replay')) {
    const binding = (await savedCast).request().postDataJSON()
    await button('方案选角').click()
    await page.getByRole('radio', { name: '解除选角' }).check()
    const cleared = page.waitForResponse(r => r.url() === first.target && r.request().method() === 'PUT')
    await button('确认解除选角').click()
    const current = (await (await cleared).json()).data
    assert.equal(current.revision, receipt.revision + 1)
    assert.equal(current.plan_cast, undefined)
    assert.equal((await page.request.put(first.target, { data: binding })).status(), 409)
    const actor = actors + '/' + copy.id
    const review = (await read(actor + '/removal')).review
    const removed = await page.request.fetch(actor + '?review=' + review, { method: 'DELETE' })
    assert.ok(removed.ok(), await removed.text())
    const retired = await page.request.post(response.url(), { data: request })
    assert.equal(retired.status(), 404, await retired.text())
    assert.deepEqual(await copies(), [])
    assert.deepEqual(await read(first.target), current)
    await button('返回画布列表').click()
    await button(current.name).click()
    await page.getByText('项目默认演员 · 江涛 · ' + twin.id, { exact: true }).waitFor()
    await page.screenshot({ path: output + '/unbound.png' })
    return
  }

  // 放弃新角色后重开同一入口，明确选择前次保存的演员。
  const field = name => page.getByRole('textbox', { name, exact: true })
  const draft = async () => {
    await page.goto(destination + '?tab=roles')
    await button('新建制作角色').click()
    await button(/^填写设定/).click()
    await field('名称').fill('老年林渡')
    await field('角色设定').fill('白发')
  }
  const back = name => page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: '返回', exact: true }).click()
  await draft()
  await button('新建项目演员并待选').click()
  const editor = page.getByRole('dialog', { name: '新建演员' })
  await editor.getByRole('textbox', { name: '名称', exact: true }).fill('吴凡')
  const created = page.waitForResponse(r => r.url().endsWith('/entities/actor') && r.request().method() === 'POST')
  await editor.getByRole('button', { name: '保存设定' }).dblclick()
  const actor = (await (await created).json()).data
  await button('上传档案照').waitFor()
  await back(actor.name)
  await button('默认演员 · 吴凡').waitFor()
  await page.getByText(/^演员已独立保存/).waitFor()
  await page.screenshot({ path: output + '/pending.png' })
  await back('新建制作角色')
  await button('放弃修改并离开').click()
  const assignments = async () => (await read(actors + '/' + actor.id + '/removal')).roles
  assert.deepEqual(await assignments(), [])
  const total = async path => (await read(path + '?project_id=' + project_id)).pagination.total
  assert.equal(await total(roles), 1)
  assert.equal(await total(actors), 4)
  await send(actors + '/' + actor.id, { name: '吴凡改名', expected_settings: { name: actor.name } }, 'PATCH')
  await draft()
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: '吴凡改名', exact: true }).check()
  await button('随建档保存').click()
  assert.deepEqual(await assignments(), [])
  const submitted = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await button('创建并选用').dblclick()
  const savedRole = (await (await submitted).json()).data
  assert.equal((await read(roles + '/' + savedRole.id)).default_actor_id, actor.id)
  assert.deepEqual(await assignments(), ['老年林渡'])
  assert.equal(await total(roles), 2)
  assert.equal(await total(actors), 4)
  assert.deepEqual(await read(first.target), receipt)
  assert.equal((await read(character)).default_actor_id, twin.id)
  console.log({ actor: actor.id, savedRole: savedRole.id })
}
