import assert from 'node:assert/strict'

export async function verifyFileImpacts({ page, b, read, save, controls, api, copy, reports, report, versions, tasks, download, alternate }) {
  const id = copy.file_id
  const file = key => api + '/api/v1/studio/files/' + key
  const note = '保留第二版的光线'
  const check = (suffix = '') => b('/checks/check/contents/' + copy.id + suffix)
  const submit = async target => {
    const preview = await read(check())
    const receipt = await read(check('/runs'), { request_id: crypto.randomUUID(),
      expected_revision: preview.revision, basis_hash: preview.basis.basis_hash, expected_calls: 1 })
    assert.equal(receipt.content.file_id, target)
    for (let i = 0; i < 100; i++) {
      if ((await reports()).some(r => r.id === receipt.id && r.results.length)) return receipt.id
      await page.waitForTimeout(200)
    }
    assert.fail('验收报告未完成 ' + receipt.id)
  }
  const plain = await read(file(alternate))
  assert.equal(plain.usage_status, 'history')
  assert.equal(plain.history_eligibility, 'eligible')
  const files = await page.context().browser().newPage({ locale: 'zh-CN' })
  await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  if (process.argv.includes('--eligibility')) {
    await files.goto(new URL('/files?file=' + alternate, page.url()).href)
    const preview = files.getByRole('dialog')
    await preview.getByText('可删除，仅预览，仍需本人确认。').waitFor({ timeout: 5000 })
    await preview.getByText(/原件删除后无法恢复/).waitFor()
    await files.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    assert.deepEqual(await read(file(alternate)), plain)
  }
  const selectedIds = [report.id, await submit(id)].sort()
  if (process.argv.includes('--batch-changes')) {
    const { verifyNewReport } = await import('./outputDeletion.mjs')
    await verifyNewReport({ page, api, read, b, save, copy, reports, third: versions[2], batch: true })
  }
  const replaced = await read(b())
  replaced.document.cards.find(card => card.id === copy.id).file_id = alternate
  await save(b, replaced)
  assert.equal((await read(file(alternate))).history_eligibility, 'retain')
  const ids = [await submit(alternate), await submit(alternate)].sort()
  assert.equal(new Set([...ids, ...selectedIds]).size, 4)
  const deletion = process.argv.includes('--delete-report') && await import('./reportDeletion.mjs')
  if (process.argv.includes('--recheck')) {
    // 生成结果的默认展示名没有扩展名，先给原件一个可直接补传的名称。
    const renamed = await page.request.patch(file(versions[2].file_id), { data: { name: 'third.mp4' } })
    assert.ok(renamed.ok(), await renamed.text())
  }
  const joint = deletion && await deletion.prepareJointReport({ b, read, save, copy, submit, versions, reports, page })
  const draft = await read(b())
  const doc = draft.document
  doc.cards = doc.cards.filter(card => card.id !== copy.id)
  doc.edges = doc.edges.filter(edge => edge.id !== 'history')
  doc.input_order.check.check_basis = ['check-video']
  delete doc.display_titles['card:' + copy.id]
  doc.material_notes = { [id]: note }
  const batch = process.argv.includes('--batch-review')
  if (batch) doc.material_notes[versions[2].file_id] = '第三版保留光线'
  if (joint) doc.material_notes[joint.third] = joint.note
  await save(b, draft)
  if (process.argv.includes('--batch-changes')) {
    const { verifyBatchChanges } = await import('./batchChanges.mjs')
    return verifyBatchChanges({ files, page, b, read, file, save, versions, controls, reports, download })
  }
  const before = await read(controls)
  const selected = await read(file(id))
  console.log('选片与报告', id, selected.canvas_locations, selectedIds)
  assert.equal(selected.history_eligibility, 'retain')
  assert.equal(selected.usage_count, 1)
  assert.equal(selected.canvas_locations[0].kind, 'selection')
  assert.deepEqual(selected.report_impacts.map(r => r.report_id).sort(), selectedIds)
  assert.equal((await page.request.delete(file(id))).status(), 409)
  await files.goto(new URL('/files?file=' + id, page.url()).href)
  const modal = files.getByRole('dialog')
  const include = modal.getByRole('checkbox', { name: '纳入本次历史影响核对' })
  await modal.getByText(note).waitFor({ timeout: 5000 })
  assert.equal(await include.count(), 0)
  const url = file(alternate)
  const history = await read(url)
  console.log('仅历史与报告', alternate, history.usage_status, ids)
  assert.equal(history.history_eligibility, 'extra_confirmation')
  assert.equal(history.usage_status, 'history')
  assert.deepEqual(history.report_impacts.map(r => r.report_id).sort(), ids)
  await files.goto(new URL('/files?file=' + alternate, page.url()).href)
  for (const rid of ids) await modal.getByRole('button', { name: '查看验收报告 #' + rid }).waitFor()
  await include.waitFor({ timeout: 3000 })
  assert.equal(await include.isChecked(), false)
  const choose = async () => {
    const refresh = files.waitForResponse(response => new URL(response.url()).pathname === new URL(url).pathname)
    await include.check()
    assert.equal((await refresh).status(), 200)
    await modal.getByText('仅核对当前文件，关闭详情后取消选择，不会删除原件。').waitFor({ timeout: 5000 })
    assert.equal(await include.isChecked(), true)
  }
  if (process.argv.includes('--layout-matrix')) {
    await files.close()
    const { verifyLayouts } = await import('./fileReviewLayouts.mjs')
    await verifyLayouts({ page, versions, read, file, reports, download, b })
    return verifyNoCalls(await read(controls))
  }
  if (batch) {
    const { verifyBatchReview } = await import('./batchReview.mjs')
    await verifyBatchReview({ files, versions, page, read, file, reports, controls, b, save, download })
    return verifyNoCalls(await read(controls))
  }
  if (joint) {
    const upload = await deletion.verifyReportDeletion({ page, files, history, joint, read, reports, file, download, tasks })
    verifyNoCalls(await read(controls))
    if (upload) {
      const { recheckReport } = await import('./recheckReport.mjs')
      await recheckReport({ page, b, read, save, controls, copy, reports, download, file, joint, upload, verifyNoCalls })
    }
    return
  }
  await choose()
  const changed = await read(b())
  changed.document.material_notes[alternate] = '保留第一版的光线和动作'
  await save(b, changed)
  await modal.getByRole('button', { name: '重新核对影响' }).click()
  await modal.getByText('保留第一版的光线和动作').waitFor()
  assert.equal(await include.isChecked(), false)
  await modal.getByText('文件影响已变化，请重新核对。').waitFor()
  for (const rid of ids) await modal.getByRole('button', { name: '查看验收报告 #' + rid }).waitFor()
  await choose()
  const identity = async data => assert.ok((await page.request.post(controls, { data })).ok())
  await identity({ subject: ['default', 'library-manager'], denied_projects: [doc.project_id] })
  const restricted = await read(url)
  assert.equal(restricted.history_eligibility, 'retain')
  assert.equal(restricted.usage_status, 'unknown')
  assert.deepEqual(restricted.report_impacts, [])
  assert.deepEqual(restricted.material_notes, {})
  await modal.getByRole('button', { name: '重新核对影响' }).click()
  await include.waitFor({ state: 'detached', timeout: 5000 })
  for (const text of ['保留第一版', ...ids]) assert.equal(await modal.getByText(text).count(), 0)
  await identity({ subject: ['default', 'admin'] })
  await files.close()
  assert.equal((await page.request.delete(url)).status(), 409)
  verifyNoCalls(await read(controls))

  function verifyNoCalls(after) {
    for (const key of ['media_calls', 'calls', 'check_calls', 'analysis_calls', 'direction_calls', 'video_posts']) {
      assert.deepEqual(after[key], before[key])
    }
  }
}
