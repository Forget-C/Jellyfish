import assert from 'node:assert/strict'

import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { queuedWrites } from './personLockRace.mjs'
import { toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyOutputDeletion({ page, b, read, runtime, download, controls, api, versions, tasks }) {
  const env = process.env
  const note = process.argv.includes('--delete-note') ? '保留背光下的挥手动作' : ''
  if (note) {
    assert.match(env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33246\/jellyfish_check_s12b46_\d+$/)
    assert.equal(env.S3_ENDPOINT_URL, 'http://127.0.0.1:39346')
  } else {
    assert.match(env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33244\/jellyfish_check_s12b44_\d+$/)
    assert.equal(env.S3_ENDPOINT_URL, 'http://127.0.0.1:39344')
  }
  assert.equal(env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  const [target, selected] = versions
  const id = target.file_id
  const url = api + '/api/v1/studio/files/' + id
  const original = await download(id)
  const upload = await page.request.post(api + '/api/v1/studio/files/upload', { multipart: {
    project_id: 'canvas-project', file: { name: 'idle.mp4', mimeType: 'video/mp4', buffer: original },
  } })
  assert.equal(upload.ok(), true, await upload.text())
  const idle = (await upload.json()).data.id
  const idleURL = api + '/api/v1/studio/files/' + idle
  const plain = await read(idleURL)
  assert.equal(plain.usage_status, 'unused')
  const write = (document, revision) => page.request.put(b(), {
    data: { document, expected_revision: revision, request_id: crypto.randomUUID() },
  })
  const annotate = async text => {
    const draft = await read(b())
    draft.document.material_notes = { ...draft.document.material_notes, [id]: text }
    const saved = await write(draft.document, draft.revision)
    assert.equal(saved.status(), 200, await saved.text())
    return saved
  }
  if (note) await annotate(note)
  const before = await read(url)
  const initial = await runtime()
  const originals = await tasks()
  const calls = await read(controls)
  const other = await download(selected.file_id)
  console.log('仅历史', id, before.usages, before.task_locations, before.projects)
  assert.equal(before.history_eligibility, note ? 'extra_confirmation' : 'eligible')
  assert.equal((await page.request.delete(url)).status(), 409)
  const project = before.deletion_project_id
  assert.equal(project, 'canvas-project')
  const review = url + '?project_id=' + project
  assert.equal((await page.request.delete(review)).status(), 409)
  assert.equal((await page.request.delete(review + '&confirmed_revision=invalid')).status(), 409)
  const files = await page.context().browser().newPage({ locale: 'zh-CN' })
  await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await files.goto(new URL('/files?file=' + id, page.url()).href)
  const modal = files.getByRole('dialog')
  const click = name => modal.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  const include = modal.getByRole('checkbox', { name: '纳入本次历史影响核对' })
  const openDeletion = async () => {
    if (note) {
      await modal.getByText(note, { exact: true }).waitFor({ timeout: 5000 })
      assert.equal(await include.isChecked(), false)
      assert.equal(await modal.getByRole('button', { name: '删除文件', exact: true }).count(), 0)
      await include.check()
    }
    await click('删除文件')
  }
  if (note) {
    assert.deepEqual(before.report_impacts, [])
    const revision = review + '&confirmed_revision=' + before.deletion_revision
    assert.equal((await page.request.delete(revision)).status(), 409)
    await include.waitFor({ timeout: 12000 })
    await include.check()
    const stale = revision + '&confirmed_history=include'
    const [saved, denied] = await queuedWrites('file', id, () => annotate('新增光线备注'), () => page.request.delete(stale))
    assert.equal(saved.status(), 200)
    assert.equal(denied.status(), 409)
    await click('重新核对影响')
    await modal.getByText('新增光线备注').waitFor({ timeout: 5000 })
    assert.equal(await include.isChecked(), false)
    await annotate(note)
    await click('重新核对影响')
  }
  await openDeletion()
  await modal.getByRole('button', { name: /^取\s*消$/ }).click({ timeout: 5000 })
  assert.deepEqual(await read(url), before)
  if (note) assert.equal(await include.isChecked(), false)
  const otherProject = 'history-share'
  const created = await page.request.post(api + '/api/v1/studio/projects', {
    data: { id: otherProject, name: '共用历史原件', style: '真人都市' },
  })
  assert.ok(created.ok(), await created.text())
  const joined = await page.request.put(url + '/projects/' + otherProject + '?request_id=' + crypto.randomUUID())
  assert.ok(joined.ok(), await joined.text())
  assert.equal((await page.request.delete(review + '&confirmed_revision=' + before.deletion_revision)).status(), 409)
  const shared = await read(url)
  assert.deepEqual(Object.keys(shared.projects).sort(), [project, otherProject])
  assert.ok(!shared.deletion_project_id)
  await files.goto(new URL('/projects/' + otherProject + '?tab=files', page.url()).href)
  await files.getByRole('button', { name: '预览' + shared.name }).click({ timeout: 12000 })
  const link = modal.getByRole('link', { name: '可在全局文件管理核对删除' })
  await link.waitFor({ timeout: 5000 })
  assert.equal(await modal.getByRole('button', { name: '删除文件', exact: true }).count(), 0)
  await files.goto(new URL(await link.getAttribute('href'), page.url()).href)
  await openDeletion()
  const revoked = { subject: ['default', 'library-manager'], denied_projects: [otherProject] }
  assert.ok((await page.request.post(controls, { data: revoked })).ok())
  const repeated = url + '?confirmed_project_ids=' + project + '&confirmed_project_ids=' + otherProject +
    '&confirmed_revision=' + shared.deletion_revision + (note ? '&confirmed_history=include' : '')
  assert.ok([403, 404, 409].includes((await page.request.delete(repeated)).status()))
  assert.ok((await page.request.post(controls, { data: { subject: ['default', 'admin'] } })).ok())
  assert.deepEqual(await read(url), shared)
  const previous = await read(b())
  const chosen = structuredClone(previous.document)
  const production = chosen.cards.find(c => c.productions?.some(p => p.model_card_id === target.card_id))
  production.production_positions.find(p => p.selection?.file_id === selected.file_id).selection = target
  const [used, retained] = await queuedWrites('file', id,
    () => write(chosen, previous.revision), () => files.request.delete(repeated))
  console.log('先选片', used.status(), retained.status())
  assert.equal(used.status(), 200, await used.text())
  assert.equal(retained.status(), 409)
  const active = await read(b())
  assert.deepEqual(active.document, chosen)
  assert.equal((await read(url)).history_eligibility, 'retain')
  assert.deepEqual(await download(id), original)
  const restored = await write(previous.document, active.revision)
  assert.equal(restored.status(), 200, await restored.text())
  await files.reload()
  await openDeletion()
  let sent = 0
  files.on('request', r => { if (r.method() === 'DELETE') sent++ })
  const receipt = files.waitForResponse(r => r.request().method() === 'DELETE')
  const current = await read(b())
  const save = () => write(chosen, current.revision)
  const [response, rejected] = await queuedWrites('file', id, async () => {
    await modal.getByRole('button', { name: '确认删除', exact: true }).dblclick()
    return receipt
  }, save)
  console.log('竞争', response.status(), rejected.status(), await rejected.text())
  assert.equal(response.status(), 200, await response.text())
  assert.equal(sent, 1)
  assert.equal(rejected.status(), 422)
  assert.deepEqual(await read(b()), current)
  assert.equal((await read(url)).deletion_status, 'pending')
  const node = initial.runs.find(run => run.id === target.run_id).nodes[0]
  const content = b('/runs/' + target.run_id + '/nodes/' + node.id + '/outputs/0/content')
  assert.equal((await page.request.get(content)).status(), 410)
  assert.equal((await page.request.get(url + '/download')).status(), 410)
  assert.equal((await runtime()).runs.find(run => run.id === target.run_id).nodes[0].output_deletions[id], 'pending')
  await files.reload()
  await files.getByText('正在删除', { exact: true }).first().waitFor({ timeout: 5000 })
  const pending = await verifyFileCleanup({ page, read, url, id, response })
  assert.deepEqual(await read(idleURL), plain)
  assert.deepEqual(await download(idle), original)
  console.log('同字节闲置', idle, '受理', pending.requested, '已清理', pending.keys)
  assert.deepEqual(await download(selected.file_id), other)
  assert.deepEqual(await tasks(), originals)
  node.output_deletions = { [id]: 'deleted' }
  node.outputs[0].available = false
  assert.deepEqual((await runtime()).runs, initial.runs)
  await page.reload()
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  const record = await openRunHistoryRecord(history, { cardId: target.card_id, runId: target.run_id })
  await record.getByText(/原件已删除/).waitFor({ timeout: 5000 })
  if (note) {
    assert.equal((await read(b())).document.material_notes[id], note)
    await record.getByText(note, { exact: true }).waitFor({ timeout: 5000 })
  }
  assert.equal(await record.getByRole('button', { name: /播放视频|另存为视频内容卡/ }).count(), 0)
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  await page.getByRole('button', { name: '镜头选片', exact: true }).click()
  await page.getByRole('button', { name: '试看 · ' + selected.file_id.slice(0, 8) }).waitFor()
  assert.equal(await page.getByRole('button', { name: '试看 · ' + id.slice(0, 8) }).count(), 0)
  console.log('已删除', id, '保留', selected.file_id)
  const end = await read(controls)
  for (const key of ['media_calls', 'video_posts', 'check_calls', 'analysis_calls']) assert.deepEqual(end[key], calls[key])
  await files.close()
}

export async function verifyFileCleanup({ page, read, url, id, response, replayStatus = 200 }) {
  const env = process.env
  const inventory = () => JSON.parse(execFileSync(env.CANVAS_TEST_PYTHON, ['-c', `
import boto3, json, os, pymysql, sys
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ["CANVAS_BROWSER_DATABASE_URL"])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username, password=unquote(url.password), database=url.path[1:]) as db:
    with db.cursor() as cur:
        cur.execute("SELECT storage_key,thumbnail_key,delete_requested_at FROM files WHERE id=%s", (sys.argv[1],))
        key, thumb, requested = cur.fetchone()
client = boto3.client("s3", endpoint_url=os.environ["S3_ENDPOINT_URL"], region_name="us-east-1",
                      aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
objects = client.list_objects_v2(Bucket=os.environ["S3_BUCKET_NAME"])
assert not objects["IsTruncated"]
print(json.dumps(dict(keys=sorted({key, thumb} - {None, ""}), requested=requested.isoformat(),
                      objects=[item["Key"] for item in objects.get("Contents", [])])))
`, id], { encoding: 'utf8' }))
  const pending = inventory()
  assert.ok(pending.keys.length && pending.keys.every(key => pending.objects.includes(key)))
  const worker = spawn(env.CANVAS_TEST_PYTHON, ['-m', 'app.task_worker'], {
    cwd: 'backend', stdio: 'inherit', env: { ...env, DATABASE_URL: env.CANVAS_BROWSER_DATABASE_URL, MCP_ENABLED: 'false' },
  })
  const stopped = once(worker, 'exit')
  try {
    for (let i = 0; i < 120 && (await read(url)).deletion_status !== 'deleted'; i++) await page.waitForTimeout(500)
  } finally {
    worker.kill()
    await stopped
  }
  const after = await read(url)
  assert.equal(after.deletion_status, 'deleted')
  assert.equal((await page.request.delete(response.url())).status(), replayStatus)
  assert.deepEqual(await read(url), after)
  assert.deepEqual(inventory(), { ...pending, objects: pending.objects.filter(key => !pending.keys.includes(key)) })
  return pending
}

// 用另一份仅备注旧版制样。先记录旧确认，再真实送验、解除内容卡占用，单独核对新增报告。
export async function verifyNewReport({ page, api, read, b, save, copy, reports, third, batch = false }) {
  const id = third.file_id
  const url = api + '/api/v1/studio/files/' + id
  const draft = await read(b())
  draft.document.material_notes = { [id]: '第三版构图可参考' }
  await save(b, draft)
  const before = await read(url)
  assert.equal(before.history_eligibility, 'extra_confirmation')
  assert.deepEqual(before.report_impacts, [])
  assert.ok(before.deletion_revision)
  const changed = await read(b())
  changed.document.cards.find(card => card.id === copy.id).file_id = id
  await save(b, changed)
  const path = '/checks/check/contents/' + copy.id
  const preview = await read(b(path))
  const receipt = await read(b(path + '/runs'), { request_id: crypto.randomUUID(),
    expected_revision: preview.revision, basis_hash: preview.basis.basis_hash, expected_calls: 1 })
  for (let i = 0; i < 100 && !(await reports()).some(r => r.id === receipt.id && r.results.length); i++) {
    await page.waitForTimeout(200)
  }
  assert.ok((await reports()).some(r => r.id === receipt.id && r.results.length))
  const restored = await read(b())
  restored.document.cards.find(card => card.id === copy.id).file_id = copy.file_id
  await save(b, restored)
  const after = await read(url)
  assert.equal(after.history_eligibility, 'extra_confirmation')
  assert.deepEqual(after.material_notes, before.material_notes)
  assert.deepEqual(after.report_impacts.map(r => r.report_id), [receipt.id])
  const stale = url + '?project_id=canvas-project&confirmed_history=include&confirmed_revision=' + before.deletion_revision
  if (batch) assert.ok(before.batch_revision)
  const request = batch ? stale + '&batch_revision=' + before.batch_revision : stale
  assert.equal((await page.request.delete(request)).status(), 409)
  assert.deepEqual(await read(url), after)
  console.log('新增报告阻断旧同意', id, receipt.id)
}
