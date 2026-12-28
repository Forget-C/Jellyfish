import assert from 'node:assert/strict'

// 丢弃已经正式生效的回执，再由独立 HTTP 请求按原操作查回。
export function operationReplay({ page, button, url, read, log, output }) {
  async function reopen(plan, step) {
    await page.goto('about:blank')
    await page.goto(url)
    await button(plan.name).click()
    const claim = button('接管方案')
    const enabled = page.locator('button[aria-label^="选用定妆照"]:enabled,button[aria-label^="选用制作角色"]:enabled')
    await claim.or(enabled).first().waitFor()
    if (await claim.isVisible()) await claim.click()
    await page.screenshot({ path: output + '/' + step + '.png' })
  }
  async function lose(action, path, change) {
    const lost = Promise.withResolvers()
    await page.route(path, async route => {
      try {
        const response = await route.fetch()
        log(['lost', response.url(), response.status(), (await response.body()).toString('base64')])
        await route.abort('connectionreset')
        assert.ok(response.ok(), await response.text())
        lost.resolve((await response.json()).data)
      } catch (error) { lost.reject(error) }
    }, { times: 1 })
    const failed = page.waitForEvent('requestfailed', r => path.test(r.url()))
    await action.dblclick()
    const [receipt, request] = await Promise.all([lost.promise, failed])
    const data = request.postDataJSON()
    const target = request.url()
    const repeat = (body = data) => page.request.fetch(target, { method: request.method(), data: body })
    const same = await repeat()
    assert.ok(same.ok(), await same.text())
    const recovered = (await same.json()).data
    if (receipt.task_id) {
      assert.equal(recovered.task_id, receipt.task_id)
      assert.equal(recovered.reused, true)
    } else assert.deepEqual(recovered, receipt)
    const changed = await repeat(change(structuredClone(data)))
    assert.equal(changed.status(), 409, await changed.text())
    return { target, receipt, data, repeat }
  }
  async function create() {
    const result = await lose(button('保存方案'), /\/shooting-plans\/[^/]+$/, data => ({ ...data, shooting_order: [] }))
    assert.deepEqual(await read(result.target), result.receipt)
    assert.equal((await read(result.target.slice(0, result.target.lastIndexOf('/')))).length, 1)
    await reopen(result.receipt, 'created')
    return result.target
  }
  async function generate({ generate, controls, first, api, looks, send, before }) {
    const unknown = process.argv.includes('--unknown')
    if (unknown) await send(controls, { media_submit_reply: 'lost' })
    const result = await lose(generate, /\/looks\/[^/]+\/tasks$/, data => ({ ...data, view_angle: 'LEFT' }))
    const id = result.receipt.task_id
    await reopen(first.plan, 'task')
    const task = () => read(api + '/api/v1/film/tasks/' + id + '/result')
    let current
    for (let i = 0; i < 100; i++) {
      current = await task()
      if (current.stage === 'submission_unknown' || ['succeeded', 'failed'].includes(current.status)) break
      await page.waitForTimeout(200)
    }
    assert.equal((await send(controls)).media_calls.length, before.media_calls.length + 1)
    if (!unknown) return result
    assert.equal(current.stage, 'submission_unknown')
    const pending = (await read(looks + '?include_pending=true')).find(row => row.name === '深海')
    assert.equal(pending.tasks.length, 1)
    assert.equal(pending.tasks[0].submission_unknown, true)
    assert.deepEqual(pending.images, [])
    await page.goto(url.split('?')[0] + '?tab=roles')
    await button('青年林渡').click()
    await button('定妆照').click()
    await button('深海').and(page.locator('button[aria-pressed]')).click()
    await page.getByText(/先核实|受理未知/).first().waitFor()
    await page.screenshot({ path: output + '/unknown.png' })
    assert.equal((await (await result.repeat()).json()).data.task_id, id)
    const checked = await task()
    assert.deepEqual({ ...checked, elapsed_ms: current.elapsed_ms }, current)
    assert.deepEqual(await read(first.target), first.plan)
    assert.equal((await send(controls)).media_calls.length, before.media_calls.length + 1)
    // 未知受理会在项目页持续轮询。关闭该页，再等所有网络记录落盘。
    await page.close()
  }
  async function apply({ first, studio, image, controls, send, before, preparation, looks }) {
    const { receipt, data, repeat, target } = await lose(button('保留此图用于当前选角'), /\/shooting-plans\/[^/]+$/, data => {
      data.look_photo.photo.purpose = '不同用途'
      return data
    })
    assert.equal(receipt.revision, first.plan.revision + 1)
    assert.deepEqual(await read(target), receipt)
    const locations = async () => (await read(studio + '/files/' + image.file_id)).plan_locations
    assert.deepEqual((await locations()).map(row => row.plan_id), [receipt.id])
    await reopen(receipt, 'applied')
    await page.getByText(/海报造型/).first().waitFor()
    await page.screenshot({ path: output + '/selected.png' })
    const totals = await send(controls)
    assert.equal(totals.media_calls.length, before.media_calls.length + 1)
    assert.equal(totals.image_charges.length, before.image_charges.length + 1)
    assert.equal(totals.image_charges.at(-1).images, 1)
    await button(/选用定妆照.*林渡/).first().click()
    const changed = page.waitForResponse(r => r.url() === target && r.request().method() === 'PUT')
    await page.getByRole('dialog', { name: /^选用定妆照/ }).getByRole('button', { name: '解除引用', exact: true }).click()
    const response = await changed
    assert.ok(response.ok(), await response.text())
    const current = (await response.json()).data
    assert.equal(current.revision, receipt.revision + 1)
    assert.equal((await repeat(data)).status(), 409)
    assert.equal((await repeat({ ...data, edit_token: response.request().postDataJSON().edit_token })).status(), 409)
    assert.deepEqual(await read(target), current)
    assert.deepEqual(await locations(), [])
    await reopen(current, 'cleared')
    await button(/选用定妆照.*林渡/).first().click()
    await page.getByText('尚未指定定妆照').waitFor()
    await page.screenshot({ path: output + '/no-photo.png' })
    const prior = (await read(looks)).find(row => row.id === preparation.receipt.id)
    const removed = await page.request.post(looks + '/' + prior.id + '/remove', { data: prior })
    assert.ok(removed.ok(), await removed.text())
    assert.equal((await preparation.repeat()).status(), 409)
    assert.deepEqual((await read(looks + '?include_pending=true')).map(row => row.name), ['试妆'])
    assert.deepEqual(await read(target), current)
    const after = await send(controls)
    assert.deepEqual(after.image_charges, totals.image_charges)
    assert.deepEqual(after.media_calls, totals.media_calls)
  }
  return { create, lose, reopen, generate, apply }
}
