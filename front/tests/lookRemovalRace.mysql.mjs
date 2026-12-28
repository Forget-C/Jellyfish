import assert from 'node:assert/strict'
import { queuedWrites } from './personLockRace.mjs'
import { request } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const record = value => process.stdout.write(JSON.stringify(value) + '\n')

// 各开一个连接，只按请求写完至收到响应头的时间核对重叠。
function exchange(url, data, method = data ? 'POST' : 'DELETE') {
  return new Promise((resolve, reject) => {
    const body = data && JSON.stringify(data)
    const req = request(url, {
      method, agent: false,
      headers: data && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    })
    let start
    req.on('error', reject)
    req.once('finish', () => { start = performance.now() })
    req.once('response', response => {
      const end = performance.now()
      let text = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { text += chunk })
      response.on('end', () => resolve({ start, end, code: response.statusCode, text }))
    })
    req.end(body)
  })
}

const { api, studio, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', PORTRAIT_CUTOVER: 'kling' },
  prefix: 'jellyfish-s05a4-t50-', port: 25502, apiPort: 25503,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { id } = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const roles = studio + '/entities/character'
  const create = name => send(roles, { id: crypto.randomUUID(), project_id: id, name })
  const source = await create('林渡')
  const target = await create('叶青')
  const url = roles + '/' + source.id + '/looks'
  const other = roles + '/' + target.id + '/looks'
  const upload = async () => {
    await page.setContent('<body>' + crypto.randomUUID() + '</body>')
    const file = { name: 'img.png', mimeType: 'image/png', buffer: await page.screenshot() }
    const response = await page.request.post(studio + '/files/upload', { multipart: { file, project_id: id } })
    const file_id = (await response.json()).data.id
    return { file_id, path: studio + '/files/' + file_id, bytes: file.buffer }
  }
  const race = async (kind, useFirst, use, remove) => {
    const [left, right] = useFirst ? [use, remove] : [remove, use]
    const results = kind === 'adopt'
      ? await queuedWrites('character', source.id, left, right)
      : await Promise.all([left(), sleep(8).then(right)])
    const [a, b] = useFirst ? results : results.reverse()
    const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start)
    record({ kind, useFirst, overlap, a, b })
    assert.ok(overlap > 0)
    assert.ok(useFirst ? [200, 201].includes(a.code) : [404, 409, 410].includes(a.code))
    assert.equal(b.code, useFirst && kind !== 'derive' ? 409 : 200)
    return JSON.parse(a.text).data
  }
  const make = (name, file_id) => send(url + '/confirm-uploads', {
    name, request_id: crypto.randomUUID(), images: [{ file_id, upload_id: crypto.randomUUID(), view_angle: 'LEFT' }],
  })
  for (const kind of ['borrow', 'derive']) for (const first of [true, false]) {
    const { file_id, path, bytes } = await upload()
    const work = await make(kind + first, file_id)
    const base = url + '/' + work.id
    const image_id = work.images[0].id
    const remove = () => exchange(base + '/remove', work)
    const borrow = () => exchange(other + '/borrowed', {
      source_character_id: source.id, look_id: work.id, image_id, file_id, purpose: '袖口',
    })
    const derive = () => exchange(base + '/derive', {
      name: '夜班', target_character_id: target.id, request_id: crypto.randomUUID(), images: [{ image_id, file_id }],
    })
    const result = await race(kind, first, kind === 'borrow' ? borrow : derive, remove)
    const detail = await send(path)
    record(detail.asset_locations)
    assert.equal(detail.usage_count, first ? (kind === 'borrow' ? 2 : 1) : 0)
    if (first && kind === 'borrow') {
      await send(other + '/borrowed/' + image_id, undefined, 'DELETE')
      assert.equal((await remove()).code, 200)
      assert.equal((await send(path)).usage_count, 0)
    }
    if (first && kind === 'derive') assert.deepEqual((await send(other))[0].images, result.images)
    assert.deepEqual(await send(url), [])
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), bytes)
  }
  for (const first of [true, false]) {
    const { file_id, path, bytes } = await upload()
    const current = url + '/' + (await make('参考' + first, (await upload()).file_id)).id
    const references = [{ file_id, role: 'identity' }]
    const use = () => exchange(current, { references, expected: { references: [] } }, 'PATCH')
    const remove = () => exchange(path + '?project_id=' + id)
    await send(controls, { pause_worker: true })
    await race('reference', first, use, remove)
    const saved = (await send(url)).find(item => current.endsWith(item.id))
    assert.deepEqual(saved.references.map(({ file_id, role }) => ({ file_id, role })), first ? references : [])
    if (first) {
      const detail = await send(path)
      record(detail.asset_locations)
      assert.equal(detail.usage_count, 1)
      await send(current, { references: [], expected: { references: saved.references } }, 'PATCH')
      assert.equal((await send(path)).usage_count, 0)
      assert.deepEqual(await (await page.request.get(path + '/download')).body(), bytes)
    } else assert.equal((await page.request.get(path + '/download')).status(), 410)
    await send(controls, { pause_worker: false })
  }
  const second = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '隐藏归属乙', style: '真人都市',
  })
  for (const first of [true, false]) {
    const { file_id, path, bytes } = await upload()
    const relation = path + '/projects/' + second.id + '?request_id=' + crypto.randomUUID()
    await send(controls, { pause_worker: true })
    await race('join', first, () => exchange(relation, undefined, 'PUT'), () => exchange(path + '?project_id=' + id))
    await send(controls, { pause_worker: false })
    if (!first) {
      assert.equal((await page.request.get(path + '/download')).status(), 410)
      continue
    }
    assert.deepEqual(await send(relation + '&action=join'), { changed: true, present: true })
    const actors = studio + '/entities/actor'
    const actor = await send(actors, { id: crypto.randomUUID(), project_id: second.id, name: '隐藏演员乙' })
    const photo = await send(actors + '/' + actor.id + '/images', { file_id, view_angle: 'FRONT' })
    await send(controls, { subject: ['default', 'admin'], denied_projects: [second.id] })
    const hidden = await send(path)
    const denied = await page.request.delete(path + '?project_id=' + id)
    assert.equal(denied.status(), 409)
    assert.equal(hidden.usage_count, null)
    assert.deepEqual(hidden.asset_locations, [])
    const info = JSON.stringify([hidden, await denied.json()])
    for (const value of [second.id, second.name, actor.id, actor.name]) assert.ok(!info.includes(value))
    await send(controls, { subject: ['another', 'admin'], denied_projects: [] })
    assert.equal((await page.request.get(path + '/download')).status(), 404)
    await send(controls, { subject: ['default', 'admin'] })
    const detail = await send(path)
    assert.deepEqual(Object.keys(detail.projects).sort(), [id, second.id].sort())
    assert.deepEqual(detail.asset_locations.map(r => [r.asset_id, r.image_id]), [[actor.id, photo.id]])
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), bytes)
  }
  const wait = async (work, status, taskId) => {
    for (let i = 0; i < 150; i++) {
      const row = (await send(url + '?include_pending=true')).find(item => item.id === work.id)
      if (row?.tasks.some(task => task.task_id === taskId && task.status === status)) return row
      await sleep(150)
    }
    assert.fail(JSON.stringify(await send(controls)))
  }
  let editSource
  for (const kind of ['generate', 'retrieve']) for (const first of [true, false]) {
    const { file_id, path, bytes } = await upload()
    const work = await make(kind + first, file_id)
    const base = url + '/' + work.id
    const remove = () => exchange(base + '/remove', work)
    const data = {
      request_id: crypto.randomUUID(), model_id: 'story-image-model', mode: 'edit',
      look_image_id: work.images[0].id, view_angle: 'LEFT', edit_instruction: '左肩加银扣',
    }
    let use = () => exchange(base + '/tasks', data)
    if (kind === 'retrieve') {
      await send(controls, { media_hold: false, media_download_reply: 'lost' })
      const { task_id } = await send(base + '/tasks', data)
      const failed = await wait(work, 'failed', task_id)
      assert.equal(failed.tasks[0].archive_action, 'retrieve')
      use = () => exchange(studio + '/generation-tasks/appearance-tasks/' + task_id + '/archive', {})
    }
    await send(controls, { pause_worker: true })
    const result = await race(kind, first, use, remove)
    const detail = await send(path)
    record({ file_id, locations: detail.asset_locations, tasks: detail.task_locations })
    if (first) {
      await send(controls, { subject: ['default', 'reader'] })
      const hidden = await send(path)
      const blocked = await page.request.delete(path)
      record({ blocked: blocked.status(), visible: hidden.task_locations, count: hidden.usage_count })
      assert.ok([403, 409].includes(blocked.status()))
      assert.equal(hidden.can_request_deletion, false)
      assert.equal(hidden.usage_count, null)
      assert.ok(!(JSON.stringify(hidden) + await blocked.text()).includes(result.task_id))
    }
    await send(controls, { subject: ['default', 'admin'], pause_worker: false, media_hold: false })
    if (first) {
      assert.ok(detail.task_locations.some(item => item.task_id === result.task_id))
      const completed = await wait(work, 'succeeded', result.task_id)
      assert.equal(completed.images.length, 2)
      if (kind === 'generate') editSource = completed
      const output = completed.tasks.find(task => task.task_id === result.task_id).archived_file_id
      assert.ok(completed.images.some(image => image.file_id === output))
      record({ output, usage: (await send(studio + '/files/' + output)).asset_locations })
    } else {
      assert.equal(detail.asset_locations.length, 0)
      const replacement = await make(work.name, (await upload()).file_id)
      assert.ok([404, 409, 410].includes((await use()).code))
      assert.deepEqual((await send(url)).find(row => row.id === replacement.id).images, replacement.images)
      assert.ok(!(await send(url)).some(item => item.id === work.id))
    }
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), bytes)
  }
  // 交付时暂时无法核对来源图。恢复后另行采用，和目标套的移除交换顺序。
  for (const first of [true, false]) {
    const input = editSource.tasks.find(task => task.status === 'succeeded')
    const member = editSource.images.find(image => image.file_id === input.archived_file_id)
    const base = url + '/' + editSource.id
    const before = (await send(controls)).media_calls.filter(call => call.submit).length
    await send(controls, { media_hold: true })
    const { task_id } = await send(base + '/tasks', {
      request_id: crypto.randomUUID(), model_id: 'story-image-model', mode: 'edit',
      look_image_id: member.id, view_angle: 'LEFT', edit_instruction: '右肩加金扣',
    })
    for (let i = 0; i < 100 && (await send(controls)).media_calls.filter(call => call.submit).length === before; i++) await sleep(100)
    assert.equal((await send(controls)).media_calls.filter(call => call.submit).length, before + 1)
    await send(controls, { unavailable_media_key: 'generated/' + input.task_id + '/0', media_hold: false })
    const stopped = await wait(editSource, 'succeeded', task_id)
    await send(controls, { unavailable_media_key: null })
    const output = stopped.tasks.find(task => task.task_id === task_id)
    assert.equal(output.delivery_status, 'conflicted')
    const file_id = output.archived_file_id
    const path = studio + '/files/' + file_id
    const bytes = await (await page.request.get(path + '/download')).body()
    const dest = await make('采用' + first, (await upload()).file_id)
    const adopt = () => exchange(base + '/tasks/' + task_id + '/adopt', {
      file_id, target_look_id: dest.id, request_id: crypto.randomUUID(),
    })
    await race('adopt', first, adopt, () => exchange(url + '/' + dest.id + '/remove', dest))
    const saved = (await send(url)).find(row => row.id === dest.id)
    if (first) assert.ok(saved.images.some(image => image.file_id === file_id))
    else assert.equal(saved, undefined)
    assert.equal((await send(path)).usage_count, first ? 1 : 0)
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), bytes)
  }
  const { media_calls, calls } = await send(controls)
  record(media_calls)
  assert.equal(media_calls.filter(call => call.submit).length, 5)
  assert.deepEqual(calls, [])
} finally {
  await cleanup()
}
