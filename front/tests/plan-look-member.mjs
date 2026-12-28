import assert from 'node:assert/strict'

// 受控身份对整台隔离服务生效。按主体串行核实正式回执，再恢复发起人放行交付。
export async function memberTakeover({ device, url, plan, first, candidate, output, read, submission, send, controls, studio }) {
  const tab = await device()
  const other = crypto.randomUUID()
  await send(studio + '/projects', { id: other, name: '未授权资料', style: '真人都市' })
  const bytes = await tab.screenshot()
  const upload = await tab.request.post(studio + '/files/upload', { multipart: {
    project_id: other, file: { name: 'private.png', mimeType: 'image/png', buffer: bytes },
  } })
  assert.ok(upload.ok(), await upload.text())
  const source = studio + '/files/' + (await upload.json()).data.id + '/download'
  assert.deepEqual(await (await tab.request.get(source)).body(), bytes)
  const input = submission.request().postDataJSON()
  const before = await send(controls)
  const member = { subject: ['default', 'limited'], denied_projects: [other] }
  const check = async stage => {
    // 先以有执行权的协作者重放原私有回执，再收回执行权验证新提交。
    await send(controls, member)
    const file = await tab.request.get(source)
    const replay = await tab.request.post(submission.url(), { data: input })
    await send(controls, { ...member, denied_actions: ['execute'] })
    const fresh = await tab.request.post(submission.url(), { data: { ...input, request_id: crypto.randomUUID() } })
    console.log(JSON.stringify({ stage, source, file: file.status(), replay: await replay.json(), fresh: await fresh.json() }))
    assert.ok([403, 404].includes(file.status()))
    assert.equal(replay.status(), 409)
    assert.equal((await replay.json()).message, 'task_request_conflict')
    assert.equal(fresh.status(), 403)
    const actual = await send(controls)
    assert.deepEqual(actual.media_calls, before.media_calls)
    assert.deepEqual(actual.image_charges, before.image_charges)
  }
  try {
    await send(controls, member)
    await tab.goto(url)
    const button = name => tab.getByRole('button', { name, exact: true })
    await button(plan.name).click()
    await button('接管方案').waitFor()
    await check('before')
    const [claim] = await Promise.all([
      tab.waitForResponse(r => r.url().endsWith('/editor') && r.request().postDataJSON()?.action === 'takeover'),
      button('接管方案').click(),
    ])
    const access = (await claim.json()).data
    console.log(JSON.stringify({ access }))
    assert.equal(access.owner, 'Limited')
    assert.ok(access.writable)
    await check('after')
    await tab.getByRole('button', { name: /选用定妆照.*林渡/ }).first().click()
    await tab.locator('figure').filter({ hasText: '多人' }).filter({ hasText: candidate.id }).getByRole('radio').check()
    await tab.getByLabel('参考用途').fill('成员接管')
    await tab.screenshot({ path: output + '/member.png' })
    const [saved] = await Promise.all([
      tab.waitForResponse(r => r.url() === first.target && r.request().method() === 'PUT'),
      button('保存到本次出镜').click(),
    ])
    assert.ok(saved.ok(), await saved.text())
    const current = (await saved.json()).data
    assert.equal(current.revision, plan.revision + 1)
    assert.deepEqual(await read(first.target), current)
    return current
  } finally {
    await send(controls, { subject: ['default', 'admin'] })
  }
}
