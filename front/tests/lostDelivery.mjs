import assert from 'node:assert/strict'

// 只丢弃已生效的首交响应。浏览器必须自己凭原操作号找回目标。
export async function recoverDelivery({ button, page, path, query, detail, read, studio }) {
  assert.equal((await read(path)).canvas_count, 1)
  console.log('首交仅新增 B，断线后核实、原样重放、改为仅设计均禁止新增画布、卡片、任务和提供方调用')
  const match = url => url.pathname.endsWith('/first-delivery')
  let original
  await page.route(match, async route => {
    original = await route.fetch()
    await route.abort('connectionreset')
  }, { times: 1 })
  const failed = page.waitForEvent('requestfailed', req => match(new URL(req.url())))
  await button.click()
  const request = await failed
  const body = request.postDataJSON()
  assert.ok(body.request_id)
  assert.equal(original.status(), 200, await original.text())
  const receipt = (await original.json()).data
  console.log('首交', body.request_id, original.status(), request.failure(), receipt.canvas_id, receipt.canvas_revision)
  const lookupUrl = detail + '/delivery-receipts/' + body.request_id + query
  const reopen = async () => {
    assert.deepEqual(await read(lookupUrl), receipt)
    assert.equal((await read(path)).canvas_count, 2)
  }
  await reopen()
  const canvas = studio + '/generation-canvases/' + receipt.canvas_id + query
  const before = await read(canvas)
  await page.getByText('交付结果待核实', { exact: true }).waitFor()
  const lookup = page.waitForResponse(r => r.url().endsWith(new URL(lookupUrl).pathname + query) && r.request().method() === 'GET')
  await page.getByRole('button', { name: '核实原交付' }).click()
  const response = await lookup
  assert.deepEqual((await response.json()).data, receipt)
  const replay = await page.request.post(request.url(), { data: body })
  assert.equal(replay.status(), 200)
  assert.deepEqual((await replay.json()).data, receipt)
  const changed = await page.request.post(request.url(), { data: { ...body, position_ids: [] } })
  assert.equal(changed.status(), 409)
  assert.match(await changed.text(), /交付操作与原提交不符/)
  assert.deepEqual(await read(canvas), before)
  await reopen()
  console.log('原号查回、重放、改目标', response.status(), replay.status(), changed.status())
  await page.getByRole('button', { name: '定位已交付镜头' }).click()
  return { response, id: body.request_id, reopen }
}
