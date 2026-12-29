import assert from 'node:assert/strict'
import { verifyFileCleanup } from './outputDeletion.mjs'

// 在 S11 assistantSelection 的原回复三件清单上继续，使用独立 S12b 私有桶夹具。
export async function reviewAssistantFiles({ page, list, ids, send, studio, controls, received, writes, releaseSelection }) {
  assert.equal(process.env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  const [selection, frame, copy] = ids
  const file = id => studio + '/files/' + id
  const bytes = async id => {
    const response = await page.request.get(file(id) + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  const originals = await Promise.all(ids.map(bytes))
  const calls = await send(controls)
  const open = async () => {
    const link = list.getByRole('link', { name: '前往文件管理核对清单' })
    const [tab] = await Promise.all([page.waitForEvent('popup'), link.click({ timeout: 5000 })])
    const dialog = tab.getByRole('dialog')
    await dialog.getByRole('button', { name: '查看明细' }).click()
    const rows = dialog.locator('[data-review-id]')
    await rows.first().waitFor({ timeout: 10000 })
    assert.deepEqual(await rows.evaluateAll(items => items.map(item => item.dataset.reviewId)), ids)
    assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 0)
    assert.ok(await dialog.getByRole('button', { name: '确认永久删除' }).isDisabled())
    return { tab, dialog }
  }
  const first = await open()
  assert.equal(await first.dialog.locator('[data-group="受保护"]').count(), 3)
  await first.dialog.getByRole('button', { name: '取消整单' }).click()
  await first.dialog.waitFor({ state: 'hidden' })
  assert.equal(new URL(first.tab.url()).search, '')
  const manual = first.tab
  await manual.getByRole('button', { name: '批量管理', exact: true }).click()
  for (const id of ids) {
    const card = manual.getByRole('article').filter({ has: manual.getByTitle(id, { exact: true }) })
    await card.getByRole('checkbox').check({ timeout: 6000 })
  }
  await manual.getByRole('button', { name: '删除文件', exact: true }).click()
  await manual.getByRole('button', { name: '查看明细' }).click()
  const rows = manual.locator('[data-review-id]')
  await rows.first().waitFor()
  assert.deepEqual((await rows.evaluateAll(items => items.map(item => item.dataset.reviewId))).sort(), [...ids].sort())
  assert.equal(await manual.locator('[data-group="受保护"]').count(), 3)
  await manual.getByRole('button', { name: '取消整单' }).click()
  await manual.close()
  assert.deepEqual(await Promise.all(ids.map(bytes)), originals)
  await releaseSelection()
  assert.equal((await send(file(selection))).usage_status, 'history')
  const cancelled = await open()
  await cancelled.dialog.getByRole('checkbox', { name: new RegExp(selection) }).check()
  await cancelled.dialog.getByRole('button', { name: '取消整单' }).click()
  await cancelled.dialog.waitFor({ state: 'hidden' })
  await cancelled.tab.close()
  assert.deepEqual(await Promise.all(ids.map(bytes)), originals)
  const { tab, dialog } = await open()
  assert.equal(await dialog.locator('[data-group="受保护"]').count(), 2)
  await dialog.getByRole('checkbox', { name: new RegExp(selection) }).check()
  assert.deepEqual(writes, [])
  const submitted = tab.waitForResponse(response => response.request().method() === 'DELETE')
  await dialog.getByRole('button', { name: '确认永久删除' }).click()
  await dialog.getByText('已受理 · #' + selection).waitFor()
  assert.equal(writes.length, 2)
  assert.ok(new URL(writes[0]).pathname.startsWith("/api/v1/studio/files/deletion/batches/"))
  assert.deepEqual(writes.slice(1).map(url => new URL(url).pathname), [new URL(file(selection)).pathname])
  const { keys } = await verifyFileCleanup({ page, read: send, url: file(selection), id: selection,
    response: await submitted, replayStatus: 409 })
  assert.deepEqual(await Promise.all([frame, copy].map(bytes)), originals.slice(1))
  const after = await send(controls)
  for (const key of ['video_posts', 'video_queries', 'video_downloads', 'media_calls', 'check_calls']) {
    assert.equal(after[key].length, calls[key].length)
  }
  assert.equal(received.length, 3)
  console.log('助手清单', ids, keys, received.length, after.video_posts.length)
}
