import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyboardRequests } from './browser-runtime.mjs'

// 仅在本票独立临时库设置失败条件。所有业务操作及核对走公开接口。
function inject(...statements) {
  execFileSync(process.env.CANVAS_TEST_PYTHON, ['-c', `
import os, pymysql, sys
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ['CANVAS_BROWSER_DATABASE_URL'])
assert url.hostname == '127.0.0.1' and url.path.startswith('/jellyfish_check_directing_s08_')
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                     password=unquote(url.password or ''), database=url.path[1:]) as db:
    with db.cursor() as cur:
        for statement in sys.argv[1:]:
            cur.execute(statement)
        db.commit()
`, ...statements])
}

// 正式内容及关联依据同一行写入。
async function rejectRevision(revision, submit) {
  inject('ALTER TABLE shooting_plans ADD CONSTRAINT block_revision CHECK (revision <> ' + revision + ')')
  try {
    const response = await submit()
    assert.equal(response.status(), 500, await response.text())
  } finally {
    inject('ALTER TABLE shooting_plans DROP CHECK block_revision')
  }
}

export async function verifyAdoption({ api, device, page, controls, send, path, scenes, detail, taskId, request }) {
  const peer = await device()
  const read = storyboardRequests(peer, controls).send
  const endpoint = api + '/api/v1/film/tasks/' + taskId + '/result'
  for (let i = 0; i < 100 && (await send(controls)).direction_calls?.length !== 2; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).direction_calls.length, 2)
  const { edit_token } = request
  const base = ({ revision, basis_version, name }) => ({ revision, basis_version, name, edit_token })
  const plan = await send(detail)
  const old = await send(detail, { ...base(plan), direction: { ...plan.direction,
    camera: { yard: { video_ratio: '', text: '手写摄影' } }, art: { yard: { text: '手写美术' } } } }, 'PUT')
  await send(controls, { report_mode: 'done' })
  for (let i = 0; i < 100 && (await read(endpoint)).status === 'running'; i++) await page.waitForTimeout(100)
  const receipt = await read(endpoint)
  assert.deepEqual(receipt.metadata.applicable_parts, ['sound'])
  assert.equal(receipt.usage.plan.requests, 2)
  const apply = { ...base(old), direction_task_id: taskId,
    direction: { ...old.direction, sound: { mist: receipt.result.parts.sound.sound } } }
  scenes[1].items.push({ id: 'rain', kind: 'action', text: '雨落到车窗上。' })
  await send(path, { structured_script: { scenes } }, 'PATCH')
  const chapter_version = (await read(path)).basis_version
  const sync = { edit_token, revision: old.revision, basis_version: old.basis_version, chapter_version, confirm: true }
  await send(detail + '/sync', { ...sync, confirm: false })
  const adopt = () => page.request.put(detail, { data: apply })
  const commit = () => peer.request.post(detail + '/sync', { data: sync })
  for (const submit of [adopt, commit]) {
    await rejectRevision(old.revision + 1, submit)
    assert.deepEqual(await read(detail), old)
    assert.deepEqual((await read(endpoint)).metadata.applicable_parts, ['sound'])
  }
  const [confirmation, adoption] = await Promise.all([commit(), adopt()])
  const replies = [adoption, confirmation]
  assert.deepEqual(replies.map(r => r.status()).sort(), [200, 409])
  const winner = await read(detail)
  assert.equal(winner.revision, old.revision + 1)
  if (replies[0].ok()) {
    assert.deepEqual(winner.direction, apply.direction)
    assert.equal(winner.basis_version, old.basis_version)
    assert.ok((await adopt()).ok())
    sync.revision = winner.revision
    await send(detail + '/sync', { ...sync, confirm: false })
    assert.ok((await commit()).ok())
  } else {
    assert.deepEqual(winner.direction, old.direction)
    assert.equal(winner.basis_version, chapter_version)
    Object.assign(apply, base(winner))
    assert.ok((await adopt()).ok())
  }
  assert.equal((await page.request.put(detail, { data: { ...apply, name: '夹带改名' } })).status(), 409)
  const final = await read(detail)
  assert.equal(final.revision, old.revision + 2)
  assert.equal(final.basis_version, chapter_version)
  assert.deepEqual(final.direction, apply.direction)
  assert.equal(final.structured_script.scenes[1].items.at(-1).id, 'rain')
  assert.equal((await commit()).status(), 409)
  assert.deepEqual(await send(detail), final)
  const jobs = detail + '/direction-tasks'
  assert.equal((await read(jobs, request)).task_id, taskId)
  assert.equal((await peer.request.post(jobs, { data: { ...request, revision: final.revision } })).status(), 409)
  assert.equal((await read(endpoint)).usage.plan.requests, 2)
  assert.equal((await send(controls)).direction_calls.length, 2)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log('race', old.id, taskId, replies.map(r => r.status()), old.revision, final.revision)
}

// 丢弃创建回执，从独立会话查回，再让修改与下一次复制竞争。
export async function verifyCopy({ page, device, send, plans, copies, data, file, source, target }) {
  const peer = await device()
  const read = storyboardRequests(peer).send
  const intent = { ...data, target_id: crypto.randomUUID() }
  const url = plans + '/' + intent.target_id
  const locations = async (...ids) => assert.deepEqual((await read(file)).plan_locations.map(row => row.plan_id).sort(),
    [source.id, target.id, ...ids].sort())
  const lost = await page.request.post(copies, { data: intent })
  assert.ok(lost.ok())
  await lost.dispose()
  const saved = await read(url)
  assert.deepEqual(saved.object_designs, target.object_designs)
  assert.deepEqual(await send(copies, intent), saved)
  assert.equal((await peer.request.post(copies, { data: { ...intent, objects: false } })).status(), 409)
  await locations(saved.id)
  const edit_token = crypto.randomUUID()
  assert.ok((await send(url + '/editor', { edit_token, action: 'open' })).writable)
  const { revision, name, basis_version } = saved
  const command = { ...intent, revision, target_id: crypto.randomUUID() }
  const copy = () => peer.request.post(url + '/copies', { data: command })
  const [modified, result] = await Promise.all([
    send(url, { edit_token, name, revision, basis_version, direction: { ...saved.direction, statement: '改后阐述' } }, 'PUT'),
    copy(),
  ])
  const discard = async detail => {
    const { token } = await read(detail + '/discard-preview')
    assert.ok((await page.request.delete(detail + '?token=' + token)).ok())
    assert.equal((await peer.request.get(detail)).status(), 404)
  }
  const child = plans + '/' + command.target_id
  if (result.ok()) {
    const snapshot = await read(child)
    assert.deepEqual(snapshot.direction, saved.direction)
    assert.deepEqual(snapshot.object_designs, saved.object_designs)
    await locations(saved.id, command.target_id)
    await discard(child)
  } else {
    assert.equal(result.status(), 409)
  }
  command.target_id = crypto.randomUUID()
  assert.equal((await copy()).status(), 409)
  assert.equal((await peer.request.get(plans + '/' + command.target_id)).status(), 404)
  await locations(saved.id)
  assert.deepEqual(await send(copies, intent), modified)
  await send(url + '/editor', { edit_token, action: 'release' })
  await discard(url)
  await locations()
  console.log('copy race', source.id, target.id, saved.id, result.status())
}

export async function verifyLate({ page, late, job, source, sourceUrl, first, edit_token, send, controls }) {
  assert.equal(late.status, 'succeeded')
  const direction = { ...source.direction, decisions: { ...source.direction.decisions, [first.id]: late.result.text } }
  const data = { name: source.name, revision: source.revision, basis_version: source.basis_version,
    edit_token, direction_task_id: job.task_id, direction }
  const response = await page.request.put(sourceUrl, { data })
  assert.equal(response.status(), 422, await response.text())
  assert.match(await response.text(), /采用候选须指定已有方案和导演决定/)
  assert.equal((await page.request.get(sourceUrl)).status(), 404)
  assert.equal((await send(controls)).direction_calls.length, late.usage.plan.requests)
}

// 在途任务不允许放弃。第二个窗口已经请求成功回执，网络响应延迟到放弃后交付。
export async function delayReceipt(device, taskUrl) {
  const peer = await device()
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  await peer.route(taskUrl, async route => {
    const response = await route.fetch()
    held.resolve(response.status())
    await release.promise
    await route.fulfill({ response })
  }, { times: 1 })
  const receipt = peer.goto(taskUrl)
  assert.equal(await held.promise, 200)
  return async () => {
    release.resolve()
    return (await (await receipt).json()).data
  }
}

// 任务已解除关联后，让方案删除触发外键失败，验证任务、引用和旧稿共同回滚。
export async function rejectDiscard({ page, send, sourceUrl, source, taskUrl }) {
  const preview = () => send(sourceUrl + '/discard-preview')
  const before = await preview()
  assert.equal(before.plan.tasks[0].status, 'succeeded')
  assert.ok(before.plan.references.length >= 2)
  inject('CREATE TABLE keep_plan AS SELECT chapter_id, id FROM shooting_plans',
    'ALTER TABLE keep_plan ADD FOREIGN KEY (chapter_id, id) REFERENCES shooting_plans (chapter_id, id)')
  try {
    const response = await page.request.delete(sourceUrl + '?token=' + before.token)
    assert.equal(response.status(), 500, await response.text())
  } finally {
    inject('DROP TABLE keep_plan')
  }
  assert.deepEqual(await preview(), before)
  assert.deepEqual(await send(sourceUrl), source)
  assert.equal((await send(taskUrl)).status, 'succeeded')
}
