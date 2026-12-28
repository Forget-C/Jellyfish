import assert from 'node:assert/strict'

export async function discardSource({ page, read, target, first, second, file, capture, button, record }) {
  const locations = (await read(file)).plan_locations
  record('shared', locations)
  const source = locations.find(row => row.plan_id === first.id)
  const other = locations.find(row => row.plan_id === second.id)
  assert.notEqual(source.chapter_id, other.chapter_id)
  const url = new URL(page.url())
  const detail = target.split('/chapters/')[0] + '/chapters/' + other.chapter_id + '/shooting-plans/' + other.plan_id
  const reopen = async name => {
    url.searchParams.set('canvases', other.chapter_id)
    await page.goto(url.href)
    await button(second.name).click()
    await page.getByText(/夜班参考/).first().waitFor()
    assert.deepEqual(await read(detail), second)
    await capture(name)
  }
  await button('返回画布列表').click()
  await reopen('before')
  await button('返回画布列表').click()
  url.searchParams.set('canvases', source.chapter_id)
  await page.goto(url.href)
  // 暂缓发出实际领取请求，覆盖重开后立即返回，仍使用真实的领取和释放回执。
  const editor = '**/shooting-plans/' + first.id + '/editor'
  const resume = Promise.withResolvers()
  await page.route(editor, async route => {
    if (route.request().postDataJSON().action === 'open') await resume.promise
    await route.continue()
  })
  const opened = page.waitForRequest(editor)
  const released = page.waitForResponse(r => r.url().endsWith('/' + first.id + '/editor') && r.request().postDataJSON().action === 'release')
  try {
    await button(first.name).click()
    assert.equal((await opened).postDataJSON().action, 'open')
    await button('返回画布列表').click()
  } finally {
    resume.resolve()
  }
  assert.ok((await released).ok())
  await page.unroute(editor)
  const preview = page.waitForResponse(r => r.url().endsWith('/discard-preview'))
  await button('放弃方案 ' + first.name).click()
  const { data } = await (await preview).json()
  record('preview', data)
  assert.equal(data.plan.id, first.id)
  assert.deepEqual(data.plan.tasks, [])
  assert.equal(data.plan.editor, null)
  assert.equal(data.plan.hidden_references, false)
  assert.deepEqual(data.plan.references, locations.slice().sort((a, b) => a.chapter_id.localeCompare(b.chapter_id)))
  await capture('preview')
  const deletion = page.waitForResponse(r => r.request().method() === 'DELETE')
  await button('确认放弃方案').click()
  const receipt = await deletion
  assert.ok(receipt.ok(), await receipt.text())
  assert.equal(new URL(receipt.url()).searchParams.get('token'), data.token)
  assert.equal((await page.request.get(target)).status(), 404)
  assert.deepEqual((await read(file)).plan_locations, [other])
  await reopen('after')
}
