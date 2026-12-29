import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function recheckReport({ page, b, read, save, controls, copy, reports, download, file, joint, upload, verifyNoCalls }) {
  const old = await reports()
  const response = await page.request.post(file('upload'), { params: { name: upload.name }, multipart: {
    project_id: 'canvas-project', file: { ...upload, mimeType: 'video/mp4' },
  } })
  assert.ok(response.ok(), await response.text())
  const next = (await response.json()).data
  assert.equal(next.name, upload.name)
  assert.notEqual(next.id, joint.third)
  assert.deepEqual(await download(next.id), upload.buffer)
  const draft = await read(b())
  const doc = draft.document
  doc.cards.push({ id: copy.id, type: copy.type, file_id: next.id })
  doc.edges.push({ id: 'new-check', source_card: copy.id, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
  doc.input_order.check.check_basis.push('new-check')
  await save(b, draft)
  assert.deepEqual(await reports(), old)
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '检查记录' }).click()
  const panel = page.getByRole('region', { name: '检查报告', exact: true })
  await panel.getByText(/原件已删除/).waitFor({ timeout: 5000 })
  verifyNoCalls(await read(controls))
  await panel.getByRole('button', { name: '按当前要求选择材料重验' }).click({ timeout: 4000 })
  const verify = page.getByRole('button', { name: '核对衔接检查' })
  await verify.waitFor({ timeout: 5000 })
  assert.equal(await verify.isDisabled(), true)
  const previous = old.find(row => row.joint_products?.length)
  const fourth = previous.joint_products[1]
  const endpoint = suffix => b('/checks/check/joint' + suffix)
  const products = [{ run_id: fourth.run_id, node_id: fourth.node_id, position: fourth.position },
    { card_id: copy.id, file_id: next.id }]
  const rejected = await page.request.post(endpoint('/preview'), {
    data: { products: [products[0], { card_id: copy.id, file_id: joint.third }] },
  })
  assert.equal(rejected.status(), 409)
  const add = async text => {
    await page.getByRole('combobox', { name: '添加当前视频' }).click()
    await page.locator('.ant-select-item-option-content:visible').filter({ hasText: text }).click({ timeout: 5000 })
  }
  await add(fourth.run_id.slice(0, 8))
  assert.equal(await verify.isDisabled(), true)
  await add(copy.id)
  await verify.click()
  const confirm = page.getByRole('button', { name: '确认衔接检查' })
  await confirm.waitFor({ timeout: 5000 })
  const plan = await read(endpoint('/preview'), { products })
  const identity = async data => assert.ok((await page.request.post(controls, { data })).ok())
  await identity({ subject: ['default', 'library-manager'], denied_projects: ['canvas-project'] })
  const denied = await page.request.post(endpoint('/runs'), { data: { products, request_id: crypto.randomUUID(),
    expected_calls: 1, basis_hash: plan.basis_hash } })
  assert.ok([403, 404].includes(denied.status()), await denied.text())
  await identity({ subject: ['default', 'admin'] })
  assert.deepEqual(await reports(), old)
  const before = await read(controls)
  verifyNoCalls(before)
  const receipt = page.waitForResponse(r => r.url().includes('/joint/runs'))
  await confirm.click({ timeout: 5000 })
  const { data } = await (await receipt).json()
  assert.ok(data.id && !old.some(r => r.id === data.id))
  for (let i = 0; i < 100; i++) {
    const rows = await reports()
    const latest = rows.find(r => r.id === data.id)
    if (!latest?.results.length) {
      await page.waitForTimeout(200)
      continue
    }
    assert.deepEqual(rows.filter(r => r.id !== data.id), old)
    assert.deepEqual(latest.joint_products.map(p => p.file_id), [joint.fourth, next.id])
    assert.equal(latest.results[0].message, '接缝待核对')
    const after = await read(controls)
    const calls = after.check_calls
    console.log('重验', previous.id, data.id, next.name, next.id, calls.at(-1).pixels, calls.at(-2).pixels)
    verifyNoCalls({ ...after, check_calls: calls.slice(0, -1) })
    assert.deepEqual(calls.at(-1).pixels, [...calls.at(-2).pixels].reverse())
    await page.reload()
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '检查记录' }).click()
    await panel.locator('video[data-preview-file-id="' + next.id + '"]').waitFor({ timeout: 5000 })
    assert.equal(await panel.getByText(/原件已删除/).count(), 0)
    return
  }
  assert.fail('未收到重验结果')
}
