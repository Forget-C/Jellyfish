import assert from 'node:assert/strict'
import { verifyFileCleanup } from './outputDeletion.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function prepareJointReport({ b, read, save, copy, submit, versions, reports, page }) {
  const third = versions[2].file_id
  const draft = await read(b())
  draft.document.cards.find(card => card.id === copy.id).file_id = third
  await save(b, draft)
  const single = await submit(third)
  const joint = suffix => b('/checks/check/joint' + suffix)
  const fourth = (await read(joint(''))).products.find(item => item.file_id === versions[3].file_id)
  const products = [{ card_id: copy.id, file_id: third },
    { run_id: fourth.run_id, node_id: fourth.node_id, position: fourth.position }]
  const plan = await read(joint('/preview'), { products })
  assert.equal(plan.estimated_calls, 1, plan.reason)
  const receipt = await read(joint('/runs'), { products, request_id: crypto.randomUUID(),
    basis_hash: plan.basis_hash, expected_calls: 1 })
  for (let i = 0; i < 100; i++) {
    const report = (await reports()).find(r => r.id === receipt.id)
    if (report?.results.length) {
      assert.equal(report.results[0].message, '接缝待核对')
      assert.deepEqual(report.joint_products.map(row => row.file_id), [third, fourth.file_id])
      return { third, ids: [single, report.id], note: '第三版落手前的光线', fourth: fourth.file_id }
    }
    await page.waitForTimeout(200)
  }
  assert.fail('接缝验收未完成')
}

export async function verifyReportDeletion({ page, files, history, joint, read, reports, file, download, tasks }) {
  const env = process.env
  const recheck = process.argv.includes('--recheck')
  if (recheck) {
    assert.match(env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33248\/jellyfish_check_s12b48_\d+$/)
    assert.equal(env.S3_ENDPOINT_URL, 'http://127.0.0.1:39348')
  } else {
    assert.match(env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33247\/jellyfish_check_s12b47_\d+$/)
    assert.equal(env.S3_ENDPOINT_URL, 'http://127.0.0.1:39347')
  }
  assert.equal(env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  const original = await reports()
  const originalTasks = await tasks()
  const buffer = recheck && await download(joint.third)
  const other = await download(joint.fourth)
  const modal = files.getByRole('dialog')
  const include = modal.getByRole('checkbox', { name: '纳入本次历史影响核对' })
  const button = name => modal.getByRole('button', { name, exact: true })
  const mixed = await read(file(joint.third))
  assert.deepEqual(mixed.report_impacts.map(r => r.report_id).sort(), joint.ids.sort())
  assert.deepEqual(history.material_notes, {})
  for (const detail of [history, mixed]) {
    const id = detail.id
    const url = file(id)
    console.log('待核对', id, detail.task_locations, detail.report_impacts, detail.material_notes)
    assert.equal(detail.deletion_project_id, 'canvas-project')
    const revision = url + '?project_id=canvas-project&confirmed_revision=' + detail.deletion_revision
    assert.equal((await page.request.delete(revision)).status(), 409)
    await files.goto(new URL('/files?file=' + id, page.url()).href)
    for (const impact of detail.report_impacts) await button('查看验收报告 #' + impact.report_id).waitFor()
    if (id === joint.third) await modal.getByText(joint.note).waitFor()
    assert.equal(await include.isChecked(), false)
    await include.check()
    await button('删除文件').click()
    await modal.getByRole('button', { name: /^取\s*消$/ }).click()
    assert.equal(await include.isChecked(), false)
    assert.deepEqual(await read(url), detail)
    await include.check()
    await button('删除文件').click()
    const receipt = files.waitForResponse(r => r.request().method() === 'DELETE')
    await button('确认删除').click()
    const response = await receipt
    assert.equal(response.status(), 200, await response.text())
    const pending = await verifyFileCleanup({ page, read, url, id, response })
    console.log('已清理', id, pending.keys)
    assert.equal((await page.request.get(url + '/download')).status(), 410)
  }
  assert.deepEqual(await reports(), original)
  assert.deepEqual(await tasks(), originalTasks)
  assert.deepEqual(await download(joint.fourth), other)
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '检查记录' }).click()
  const panel = page.getByRole('region', { name: '检查报告', exact: true })
  await panel.getByText('接缝待核对').first().waitFor({ timeout: 6000 })
  await panel.getByText('红色片尾', { exact: false }).first().waitFor()
  await panel.getByText(joint.note).waitFor({ timeout: 5000 })
  await panel.getByText("费用未知", { exact: true }).waitFor({ timeout: 5000 })
  await panel.getByText(/原件已删除/).waitFor()
  const video = id => panel.locator('video[data-preview-file-id="' + id + '"]')
  assert.equal(await video(joint.third).count(), 0)
  await panel.getByText(/固定视频产物/).click()
  await video(joint.fourth).evaluate(element => element.play())
  await files.close()
  if (recheck) return { buffer, name: mixed.name }
}
