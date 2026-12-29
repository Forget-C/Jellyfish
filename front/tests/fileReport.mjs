import assert from 'node:assert/strict'

export async function verifyFileReport({ page, endpoint, read, send, file, controls, copy, saved, verify, held }) {
  const url = file(saved)
  const edit = async change => {
    const { document, revision } = await read(endpoint(''))
    change(document)
    await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  }
  await edit(doc => {
    doc.cards.push({ id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
      acceptance_requirements: [{ id: 'light', content: '确认画面光线', stage: 'post' }] })
    doc.edges.push({ id: 'observe', source_card: copy.id, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
    doc.input_order.check = { check_basis: ['observe'] }
  })
  const check = '/checks/check/contents/' + copy.id
  const preview = await read(endpoint(check))
  assert.equal(preview.estimated_calls, 1, JSON.stringify(preview))
  const denied = async () => assert.equal((await page.request.delete(url)).status(), 409)
  await verify(saved, held)
  await denied()
  await send(controls, { hold_file_check: true })
  const receipt = await send(endpoint(check + '/runs'), { request_id: crypto.randomUUID(), expected_revision: preview.revision,
    basis_hash: preview.basis.basis_hash, expected_calls: 1 })
  assert.equal(receipt.content.file_id, saved)
  const pending = await read(url)
  assert.equal(pending.usage_count, 2, JSON.stringify(pending))
  await denied()
  await edit(doc => {
    doc.cards = doc.cards.filter(card => card.id !== copy.id)
    doc.edges = doc.edges.filter(edge => edge.id !== 'observe')
    delete doc.input_order.check
  })
  for (let i = 0; i < 100 && !(await read(controls)).check_calls.length; i++) await page.waitForTimeout(150)
  const running = await read(url)
  assert.equal(running.usage_count, 1)
  assert.deepEqual(running.canvas_locations, [])
  assert.deepEqual(running.task_locations.filter(task => task.role === 'input').map(task => task.state), ['running'])
  await denied()
  await send(controls, { check_release: true })
  const reports = () => read(endpoint('/checks/check/reports'))
  for (let i = 0; i < 100 && !(await reports())[0]?.results.length; i++) await page.waitForTimeout(150)
  const [report] = await reports()
  assert.equal(report.results[0]?.outcome, 'risk', JSON.stringify(report))
  await verify(saved)
  assert.deepEqual((await read(url)).report_impacts.map(item => item.report_id), [report.id])
  await denied()
  assert.deepEqual(await reports(), [report])
  const before = await read(controls)
  const files = await page.context().browser().newPage({ locale: 'zh-CN' })
  await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await files.goto(new URL('/files?file=' + saved, page.url()).href)
  const modal = files.getByRole('dialog')
  await modal.getByText('需要额外确认，默认不纳入删除。').waitFor({ timeout: 5000 })
  await modal.getByText('删除后保留报告、文字证据和原结论，无法再复看这份材料。').waitFor()
  await modal.getByRole('button', { name: '查看验收报告 #' + report.id }).click()
  await modal.getByText(/核对材料/).first().waitFor()
  await files.close()
  const project = (await read(endpoint(''))).document.project_id
  await send(controls, { subject: ['default', 'library-manager'], denied_projects: [project] })
  const restricted = await read(url)
  assert.deepEqual(restricted.report_impacts, [])
  assert.equal(restricted.usage_status, 'unknown')
  assert.ok(!JSON.stringify(restricted).includes(report.id))
  assert.equal((await page.request.get(endpoint('/checks/check/reports'))).status(), 403)
  await denied()
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await reports(), [report])
  assert.ok((await page.request.get(url + '/download')).ok())
  const after = await read(controls)
  for (const key of ['media_calls', 'calls', 'check_calls', 'analysis_calls', 'direction_calls', 'video_posts']) {
    assert.deepEqual(after[key], before[key])
  }
  console.log('送验内容卡', copy.id, saved, report.id, running.task_locations, before.check_calls.length)
}
