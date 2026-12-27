import assert from 'node:assert/strict'

export async function verifyLayoutRecovery({ page, panel, open, admission, canvas, url, canvasChatApi, readCanvasChat, proposalRequests }) {
  const response = await admission
  assert.equal(response.status(), 202)
  const { turn_id: id } = (await response.json()).data
  const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
  const inspect = async () => (await readCanvasChat(canvas.id, query)).turns.find(turn => turn.request_id === id)
  const path = page.url()
  const left = async tab => tab.locator('[data-card-id="target"]').evaluate(el => Number.parseFloat(el.style.left))
  const original = await left(page)
  await panel.getByRole('button', { name: '确认布局' }).waitFor()
  const initial = await inspect()
  assert.equal(initial.layout.state, 'proposed')
  assert.equal(proposalRequests.length, 4)
  const decision = { action: 'approve', group_ids: [initial.proposal.groups[0].id], decision_id: 'mixed',
    expected_revision: response.request().postDataJSON().context.revision, approve_layout: true }
  // Leave before the server commits. The next load must recover the edit and perform the waiting move once.
  const endpoint = canvasChatApi + '/' + canvas.id + '/proposals/' + id + query
  const approve = () => page.request.post(endpoint, { data: decision })
  // Send from a blank same-origin document so no editor can claim the layout yet.
  const blank = new URL('/empty', path).href
  await page.route(blank, route => route.fulfill({ contentType: 'text/html', body: '<title>Offline</title>' }), { times: 1 })
  await page.goto(blank)
  const proposal = new URL(endpoint).pathname + query
  let receipt
  await page.route(new URL(proposal, path).href, async route => {
    receipt = await route.fetch()
    await route.abort()
  }, { times: 1 })
  await assert.rejects(page.evaluate(({ proposal, decision }) => fetch(proposal, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(decision),
  }), { proposal, decision }), /Failed to fetch/)
  assert.equal(receipt.status(), 200, await receipt.text())
  assert.equal((await inspect()).layout.state, 'waiting')
  const doc = async () => (await (await fetch(url)).json()).data
  const saved = await doc()
  assert.equal(saved.document.cards.find(card => card.id === 'target').prompt.segments[0].text, '缓慢推近')
  const routePattern = '**/chat/sessions/canvas/*/layout/**'
  const actions = []
  await page.route(routePattern, route => {
    const action = route.request().postDataJSON().action
    actions.push(action)
    return action === 'applied' ? route.abort() : route.continue()
  })
  const lost = page.waitForRequest(req => req.url().includes('/layout/' + id) && req.postDataJSON().action === 'applied')
  await page.goto(path)
  await open()
  await lost
  assert.equal(await left(page), original + 70)
  await page.goto('about:blank')
  const pending = await inspect()
  assert.equal(pending.layout.state, 'executing')
  assert.equal(pending.proposal.groups[0].state, 'applied')
  console.log('layout interrupted', id, original, actions, proposalRequests.length)
  const other = await page.context().browser().newPage({ viewport: canvas.project_id ? { width: 390, height: 844 } : page.viewportSize() })
  other.setDefaultTimeout(8000)
  try {
    await other.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    other.on('request', req => { if (req.url().includes('/layout/' + id)) actions.push('other') })
    await other.goto(path)
    await other.getByRole('button', { name: '打开画布助手', exact: true }).click()
    await other.getByText('布局已批准，执行结果待核实', { exact: true }).first().waitFor()
    await other.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
    assert.equal(await left(other), original)
    assert.equal((await inspect()).layout.state, 'executing')
    const retry = await approve()
    assert.equal(retry.status(), 200)
    assert.deepEqual((await retry.json()).data.receipt, (await receipt.json()).data.receipt)
    assert.equal((await doc()).revision, saved.revision)
    assert.equal((await inspect()).layout.state, 'executing')
    assert.ok(!actions.includes('other'))
  } finally {
    await other.close()
  }
  await page.unroute(routePattern)
  await page.route(routePattern, route => {
    actions.push(route.request().postDataJSON().action)
    return route.continue()
  })
  await page.goto(path)
  await open()
  await panel.getByText('布局已执行', { exact: true }).first().waitFor()
  assert.equal(await left(page), original + 70)
  assert.equal(actions.filter(item => item === 'claim').length, 1)
  assert.equal((await inspect()).layout.state, 'applied')
  assert.deepEqual((await inspect()).approval_audit, pending.approval_audit)
  const replay = await approve()
  assert.equal(replay.status(), 200)
  const savedReceipt = (await receipt.json()).data.receipt
  assert.ok(savedReceipt)
  assert.deepEqual((await replay.json()).data.receipt, savedReceipt)
  assert.equal((await doc()).revision, saved.revision)
  assert.equal(proposalRequests.length, 4)
  await page.unroute(routePattern)
  console.log('layout recovered', id, actions)
}
