import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

export async function verifyBatchReview({ files, versions, page, read, file, reports, controls, b, save, download }) {
  const [report, used, note, plainHistory, extraNote] = versions.map(v => v.file_id)
  const current = versions.at(-1).file_id
  const estimate = process.argv.includes('--estimates')
  const replay = process.argv.includes('--replay-batch')
  const mixed = process.argv.includes('--mixed-recovery')
  const submit = mixed || replay || process.argv.includes('--accept-batch')
  if (mixed) {
    assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33266\/jellyfish_check_s12b66_\d+$/)
    assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:39366')
    assert.equal(process.env.S3_BUCKET_NAME, 'jf66-' + process.env.CANVAS_BROWSER_DATABASE_URL.split('_').at(-1))
  } else if (replay) {
    assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33257\/jellyfish_check_s12b57_\d+$/)
    assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:39357')
    assert.match(process.env.S3_BUCKET_NAME, /^jf57-\d+$/)
  } else if (submit) {
    assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33255\/jellyfish_check_s12b55_\d+$/)
    assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:39355')
  } else assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, estimate
    ? /@127\.0\.0\.1:33254\/jellyfish_check_s12b54_\d+$/
    : /@127\.0\.0\.1:33253\/jellyfish_check_s12b53_\d+$/)
  if (!submit) assert.equal(process.env.S3_ENDPOINT_URL, estimate ? 'http://127.0.0.1:39354' : 'http://127.0.0.1:39353')
  assert.equal(process.env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  const bytes = estimate && await download(note)
  const upload = async (buffer, fields = {}) => {
    const response = await page.request.post(file('upload'), { multipart: {
      ...fields, file: { name: 'copy.mp4', mimeType: 'video/mp4', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.id
  }
  const omitted = submit && await upload(await download(note))
  const uncertain = submit && await upload(await download(note))
  const copies = estimate ? [await upload(bytes), await upload(bytes), await upload(Buffer.alloc(0)), await upload(bytes)] : []
  const deniedProject = 'other-' + crypto.randomUUID().slice(0, 8)
  if (mixed) {
    const project = await page.request.post(new URL('/api/v1/studio/projects', file(note)).href, {
      data: { id: deniedProject, name: deniedProject, style: '真人都市' },
    })
    assert.ok(project.ok(), await project.text())
    for (const id of ['canvas-project', deniedProject]) {
      const joined = await page.request.put(file(uncertain) + '/projects/' + id + '?request_id=' + crypto.randomUUID())
      assert.ok(joined.ok(), await joined.text())
    }
  }
  let denied, incomplete
  if (estimate) {
    const project = await page.request.post(new URL('/api/v1/studio/projects', file(note)).href, {
      data: { id: deniedProject, name: deniedProject, style: '真人都市' },
    })
    assert.ok(project.ok(), await project.text())
    denied = await upload(bytes, { project_id: deniedProject })
    incomplete = await upload(bytes, {
      project_id: 'canvas-project', usage_kind: 'canvas_content', source_ref: (await read(b())).id + ':missing',
    })
    assert.equal((await read(file(incomplete))).usage_status, 'unknown')
    // 旧版原件可能没有登记大小。只清除此轮独立上传件的长度，再从公开入口核对。
    execFileSync(process.env.CANVAS_TEST_PYTHON, ['-c', `
import boto3, os, pymysql, sys
from urllib.parse import urlsplit
url = urlsplit(os.environ['CANVAS_BROWSER_DATABASE_URL'])
assert url.hostname == '127.0.0.1' and url.port == 33254 and url.path.startswith('/jellyfish_check_s12b54_')
assert os.environ['S3_BUCKET_NAME'] == 'jf54-' + url.path.split('_')[-1]
client = boto3.client('s3', endpoint_url=os.environ['S3_ENDPOINT_URL'], region_name='us-east-1',
                      aws_access_key_id='synthuser', aws_secret_access_key='synthpass')
preview = 'previews/' + sys.argv[1] + '.png'
client.put_object(Bucket=os.environ['S3_BUCKET_NAME'], Key=preview, Body=b'preview')
with pymysql.connect(host=url.hostname, port=url.port, user=url.username, password=url.password, database=url.path[1:]) as db:
    with db.cursor() as cur:
        assert cur.execute("UPDATE files SET size_bytes=NULL,thumbnail_key=%s WHERE id=%s", (preview, sys.argv[1])) == 1
    db.commit()
`, copies[3]])
    assert.equal(await (await page.request.get(file(copies[3]) + '/thumbnail')).text(), 'preview')
    assert.equal((await read(file(copies[3]))).size_bytes, undefined)
  }
  const snapshot = () => Promise.all([report, used, note, current, ...copies].map(id => read(file(id))))
  const before = await snapshot()
  console.log(before.map(d => [d.id, d.usage_status, d.history_eligibility, d.can_request_deletion]))
  const evidence = await reports()
  files.on('pageerror', error => console.error(error))
  await files.goto(new URL('/files', page.url()).href)
  const click = name => files.getByRole('button', { name, exact: true }).click({ timeout: 8000 })
  await click('批量管理')
  await files.getByText('已选 0 项').waitFor({ timeout: 5000 })
  await files.getByText('全选筛选结果', { exact: true }).click({ timeout: 5000 })
  await click('删除文件')
  await click('查看明细')
  const dialog = files.getByRole('dialog')
  const item = id => dialog.locator('[data-review-id="' + id + '"]')
  const check = id => item(id).getByRole('checkbox')
  await item(report).waitFor({ timeout: 12000 })
  for (const [id, group] of [[report, '需额外确认'], [used, '受保护'], [note, '需额外确认'], [current, '受保护']]) {
    assert.equal(await item(id).getAttribute('data-group'), group)
    assert.equal(await check(id).isChecked(), false)
  }
  assert.ok(await check(used).isDisabled())
  const summary = async (n, size, unknown = 1) => {
    const status = dialog.getByRole('status')
    await status.waitFor({ timeout: 3000 })
    const content = await status.innerText()
    console.log(content)
    assert.ok(content.includes('所选原件 15 · 可删除 6 · 需额外确认 2 · 受保护 7 · 实际纳入 ' + n))
    assert.ok(content.includes('预计释放 ' + size + ' B · 文件大小未知 ' + unknown))
  }
  const base = estimate && bytes.length * 2 + (await download(plainHistory)).length + (await download(extraNote)).length
  if (estimate) {
    console.log(await dialog.locator('article').evaluateAll(rows => rows.map(row => [row.dataset.reviewId, row.dataset.group])))
    assert.equal(new Set(copies).size, 4)
    for (const id of copies) assert.ok(await check(id).isChecked())
    assert.equal(await item(copies[2]).getByText('0 B', { exact: true }).count(), 1)
    assert.equal(await item(copies[3]).getByText('文件大小未知', { exact: true }).count(), 1)
    await summary(6, base)
    await check(copies[3]).uncheck()
    await summary(5, base, 0)
    await check(copies[3]).check()
  }
  await check(note).check()
  assert.equal(await check(report).isChecked(), false)
  if (estimate) await summary(7, base + bytes.length)
  await check(report).check()
  if (estimate) {
    await summary(8, base + bytes.length + (await download(report)).length)
    await check(report).uncheck()
    await check(note).uncheck()
    await summary(6, base)
  }
  await click('取消整单')
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await reports(), evidence)
  const draft = await read(b())
  delete draft.document.material_notes[note]
  if (estimate) draft.document.material_notes[extraNote] = '独立备注'
  await save(b, draft)
  await files.reload()
  await click('批量管理')
  await files.getByText('已选 0 项').waitFor({ timeout: 5000 })
  await files.getByText('全选筛选结果', { exact: true }).click({ timeout: 5000 })
  await click('删除文件')
  await click('查看明细')
  await item(note).waitFor({ timeout: 12000 })
  assert.equal(await check(note).isChecked(), true)
  assert.equal(await check(report).isChecked(), false)
  if (submit) {
    if (mixed) {
      await check(report).check()
      const { mixedRecovery } = await import('./mixedRecovery.mjs')
      return mixedRecovery({ page, files, read, file, download, b, save, versions, controls, reports, evidence,
        shared: uncertain, idle: omitted, deniedProject, click, dialog, check, upload })
    }
    await check(omitted).uncheck()
    await check(report).check()
    const changed = await read(b())
    changed.document.material_notes[note] = '新备注'
    await save(b, changed)
    const original = await read(file(omitted))
    assert.ok(original.batch_revision)
    assert.equal((await page.request.delete(file(omitted) + '?batch_revision=invalid')).status(), 409)
    const become = async data => assert.ok((await page.request.post(controls, { data })).ok())
    const previous = file(omitted) + '?batch_revision=' + original.batch_revision
    await become({ subject: ['default', 'library-manager'] })
    assert.equal((await page.request.delete(previous)).status(), 409)
    await become({ subject: ['default', 'reader'] })
    assert.equal((await page.request.delete(previous)).status(), 403)
    await become({ subject: ['default', 'admin'], read_only: true })
    const history = before[0]
    const oldReport = file(report) + '?project_id=canvas-project&confirmed_history=include&confirmed_revision=' +
      history.deletion_revision + '&batch_revision=' + history.batch_revision
    const restricted = await page.request.delete(oldReport)
    assert.ok([403, 404].includes(restricted.status()), await restricted.text())
    await become({ subject: ['default', 'admin'] })
    assert.deepEqual(await read(file(omitted)), original)
    assert.deepEqual(await read(file(report)), history)
    if (replay) {
      const { replayBatch } = await import('./batchReplay.mjs')
      return replayBatch({ files, page, report, note, uncertain, omitted, used, read, file, click, dialog,
        become, download, upload, evidence, reports })
    }
    const submitted = files.waitForResponse(res => res.request().method() === 'DELETE' &&
      new URL(res.url()).pathname.endsWith('/' + report))
    const sent = []
    files.on('request', req => {
      if (req.method() === 'DELETE') sent.push(new URL(req.url()).pathname.split('/').pop())
    })
    await files.route('**/files/' + uncertain + '*', route => route.request().method() === 'DELETE'
      ? route.abort('connectionfailed') : route.continue())
    await click('确认永久删除')
    for (const [id, result] of [[report, '已受理'], [note, '未受理'], [uncertain, '待核实']]) {
      await dialog.getByText(result + ' · #' + id, { exact: true }).waitFor({ timeout: 8000 })
    }
    assert.deepEqual(sent.sort(), [report, note, uncertain].sort())
    assert.equal((await read(file(report))).deletion_status, 'pending')
    assert.equal((await page.request.get(file(report) + '/download')).status(), 410)
    assert.deepEqual((await read(file(note))).material_notes, { [changed.id]: '新备注' })
    for (const id of [omitted, uncertain, note, used]) assert.ok((await download(id)).length)
    console.log('批量回执', await dialog.innerText())
    const { verifyFileCleanup } = await import('./outputDeletion.mjs')
    const removal = await verifyFileCleanup({ page, read, url: file(report), id: report, response: await submitted, replayStatus: 409 })
    console.log('批量清理', removal.keys)
    assert.deepEqual(await reports(), evidence)
    assert.deepEqual(await read(file(omitted)), original)
    await files.close()
    return
  }
  await item(used).locator('summary').click()
  await item(used).locator('a[href*="/canvases/"]').first().waitFor({ timeout: 3000 })
  await click('取消整单')
  await dialog.waitFor({ state: 'hidden' })
  await files.getByText('已选 0 项').waitFor({ timeout: 5000 })
  await files.getByText('全选筛选结果', { exact: true }).click({ timeout: 5000 })
  await files.getByText(/已选 [1-9]/).waitFor({ timeout: 5000 })
  const identity = async data => assert.ok((await page.request.post(controls, { data })).ok())
  await identity({ subject: ['default', 'library-manager'], denied_projects: [draft.document.project_id] })
  await click('删除文件')
  await click('查看明细')
  await item(report).waitFor({ timeout: 12000 })
  assert.ok(await check(report).isDisabled())
  assert.equal(await item(report).getByText(/查看验收报告/).count(), 0)
  await click('取消整单')
  await identity({ subject: ['default', 'admin'] })
  // 另一会话在固定名单后提交单件，已受理项不能在批量清单再次纳入。
  await files.reload()
  await click('批量管理')
  await files.getByText('全选筛选结果', { exact: true }).click({ timeout: 5000 })
  await files.getByText(/已选 [1-9]/).waitFor({ timeout: 5000 })
  const url = file(note)
  const plain = await read(url)
  const query = '?project_id=canvas-project&confirmed_revision=' + plain.deletion_revision
  assert.equal((await page.request.delete(file(used) + query + '&confirmed_history=include')).status(), 409)
  const response = await page.request.delete(url + query)
  assert.equal(response.status(), 200, await response.text())
  assert.equal((await read(url)).deletion_status, 'pending')
  if (estimate) {
    await identity({ subject: ['default', 'admin'], denied_projects: [deniedProject] })
    assert.equal((await read(file(denied))).usage_status, 'unknown')
    assert.equal((await read(file(plainHistory))).history_eligibility, 'eligible')
  }
  await click('删除文件')
  await click('查看明细')
  await item(note).waitFor({ timeout: 12000 })
  assert.ok(await check(note).isDisabled())
  if (estimate) {
    for (const id of [used, current, denied, incomplete, note]) assert.ok(await check(id).isDisabled())
    for (const id of [report, extraNote]) {
      assert.equal(await item(id).getAttribute('data-group'), '需额外确认')
      assert.equal(await check(id).isChecked(), false)
    }
    assert.ok(await check(plainHistory).isChecked())
    await identity({ subject: ['default', 'admin'] })
  }
  await click('取消整单')
  const { verifyFileCleanup } = await import('./outputDeletion.mjs')
  const removal = await verifyFileCleanup({ page, read, url, id: note, response })
  console.log('仅单件清理', removal.keys)
  assert.deepEqual(await reports(), evidence)
  await files.close()
}
