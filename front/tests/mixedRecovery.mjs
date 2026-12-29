import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { verifyFileCleanup } from './outputDeletion.mjs'

// 第一个 Worker 在向本地存储请求原件长度时中断，未发给真实桶。
async function interruptWorker() {
  const env = process.env
  const proxy = createServer()
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const worker = spawn(env.CANVAS_TEST_PYTHON, ['-m', 'app.task_worker'], {
    cwd: 'backend', stdio: 'inherit', env: { ...env, DATABASE_URL: env.CANVAS_BROWSER_DATABASE_URL,
      MCP_ENABLED: 'false', S3_ENDPOINT_URL: 'http://127.0.0.1:' + proxy.address().port },
  })
  const stopped = once(worker, 'exit')
  try {
    const [req] = await once(proxy, 'request', { signal: AbortSignal.timeout(45000) })
    assert.equal(req.method, 'HEAD')
    assert.ok(req.url.startsWith('/' + env.S3_BUCKET_NAME + '/generated/'))
    console.log('中断', req.url)
  } finally {
    worker.kill('SIGKILL')
    proxy.closeAllConnections()
    proxy.close()
    await stopped
  }
}

export async function mixedRecovery({ page, files, read, file, download, b, save, versions, controls, reports, evidence,
  shared, idle, deniedProject, click, dialog, check, upload }) {
  const [report, previous, chosen] = versions.map(v => v.file_id)
  const ids = [shared, idle, chosen, report].sort()
  const bytes = new Map()
  for (const id of [...ids, previous]) bytes.set(id, await download(id))
  const projects = ['canvas-project', deniedProject]
  assert.deepEqual(Object.keys((await read(file(shared))).projects).sort(), projects)
  assert.equal((await read(file(idle))).usage_status, 'unused')
  assert.equal((await read(file(chosen))).history_eligibility, 'eligible')
  for (const id of ids) assert.ok(await check(id).isChecked(), id)
  const estimate = ids.reduce((sum, id) => sum + bytes.get(id).length, 0)
  assert.ok((await dialog.getByRole('status').innerText()).includes('预计释放 ' + estimate + ' B'))
  console.log('原单', { shared, idle, chosen, report, previous, estimate })
  const identity = async (user, denied_projects = []) => {
    const data = { subject: ['default', user], denied_projects }
    assert.ok((await page.request.post(controls, { data })).ok())
  }
  const held = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const sent = new Map()
  let lost
  await files.route('**/files/*', async route => {
    const req = route.request()
    if (req.method() !== 'DELETE') return route.continue()
    held.resolve()
    await resume.promise
    const id = new URL(req.url()).pathname.split('/').pop()
    sent.set(id, req.url())
    if (id !== report) return route.continue()
    lost = await route.fetch()
    await route.abort('connectionfailed')
  })
  const manifest = files.waitForRequest(req => req.method() === 'POST' && req.url().includes('/deletion/batches/'))
  await click('确认永久删除')
  await held.promise
  const registration = await manifest
  assert.deepEqual(Object.keys(registration.postDataJSON().revisions).sort(), ids)
  const draft = await read(b())
  const position = draft.document.cards.flatMap(c => c.production_positions ?? []).find(p => p.selection?.file_id === previous)
  position.selection = versions[2]
  await save(b, draft)
  const joined = await page.request.put(file(idle) + '/projects/canvas-project?request_id=' + crypto.randomUUID())
  assert.ok(joined.ok(), await joined.text())
  await identity('admin', [deniedProject])
  assert.equal((await read(file(shared))).usage_status, 'unknown')
  resume.resolve()
  const expect = (id, label) => dialog.getByText(label + ' · #' + id, { exact: true }).waitFor({ timeout: 8000 })
  await expect(report, '待核实')
  await expect(shared, '未受理')
  await expect(idle, '未受理')
  await expect(chosen, '未受理')
  assert.equal(lost.status(), 200)
  assert.deepEqual([...sent.keys()].sort(), ids)
  assert.deepEqual(new URL(sent.get(shared)).searchParams.getAll('confirmed_project_ids').sort(), projects)
  assert.equal(new URL(sent.get(report)).searchParams.get('confirmed_history'), 'include')
  const receipt = file('deletion/batches') + '?batch_id=' + registration.url().split('/').pop()
  const pending = await read(receipt)
  console.log('本人原单', pending)
  assert.deepEqual(pending.results, { [report]: 'accepted', [shared]: 'rejected', [idle]: 'rejected', [chosen]: 'rejected' })
  for (const id of ids) assert.equal(pending.accounting[id].estimated_bytes, bytes.get(id).length)
  await identity('library-manager')
  assert.equal((await (await page.request.get(receipt)).json()).data, null)
  await identity('admin')
  const later = await upload(bytes.get(idle))
  await files.reload()
  await files.getByPlaceholder('搜索文件名或标签').fill('copy.mp4')
  await files.getByPlaceholder('搜索文件名或标签').press('Enter')
  await click('批量管理')
  await click('查看删除申请')
  await expect(report, '已受理')
  for (const id of [shared, idle, chosen]) await expect(id, '未受理')
  assert.equal(await dialog.locator('article').count(), 4)
  console.log(await dialog.innerText())
  assert.equal((await dialog.innerText()).split('重新核对影响').length - 1, 3)
  const changed = dialog.getByRole('article').filter({ hasText: chosen })
  const popup = files.waitForEvent('popup')
  await changed.getByRole('link', { name: '重新核对影响' }).click({ timeout: 5000 })
  const review = await popup
  await review.getByRole('dialog').getByText(/正式选片/).first().waitFor({ timeout: 12000 })
  await review.close()
  await interruptWorker()
  assert.deepEqual(await read(receipt), pending)
  const removal = await verifyFileCleanup({ page, read, url: file(report), id: report, response: lost, replayStatus: 409 })
  const done = await read(receipt)
  console.log('清理', removal.keys, done)
  const expected = structuredClone(pending)
  Object.assign(expected.accounting[report], { state: 'deleted', original_bytes: bytes.get(report).length, thumbnail_bytes: 0 })
  assert.deepEqual(done, expected)
  for (const url of sent.values()) assert.equal((await page.request.delete(url)).status(), 409)
  assert.deepEqual(await read(receipt), done)
  assert.deepEqual((await read(b())).document, draft.document)
  assert.deepEqual(await reports(), evidence)
  assert.deepEqual(Object.keys((await read(file(shared))).projects).sort(), projects)
  assert.deepEqual(Object.keys((await read(file(idle))).projects), ['canvas-project'])
  assert.equal((await read(file(chosen))).canvas_locations[0].kind, 'selection')
  for (const id of [shared, idle, previous, chosen]) assert.deepEqual(await download(id), bytes.get(id))
  assert.deepEqual(await download(later), bytes.get(idle))
  await click('刷新统计')
  await dialog.getByText('原件已释放 ' + bytes.get(report).length + ' B', { exact: true }).waitFor({ timeout: 5000 })
  await files.close()
}
