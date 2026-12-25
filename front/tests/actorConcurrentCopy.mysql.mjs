import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, output, cleanup } = await storyRuntime({
  prefix: 's05a2_t37-', port: 38437, apiPort: 39437, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id, name }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)

  async function add(color, label, actor = local) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()

    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  const front = await add('red', '正面')
  const path = actor => actors + '/' + actor.id
  const publish = path(local) + '/publish-to-library'
  const snapshot = ({ id, file_id, view_angle, is_primary, is_view_default }) => ({
    id, file_id, view_angle, is_primary, is_view_default,
  })
  const first = { request_id: crypto.randomUUID(), name: '甲版', expected_actor_fields: {}, expected_profile_images: [snapshot(front)] }
  const reject = async (url, data, status = 409) => {
    const response = await page.request.post(url, { data })
    assert.equal(response.status(), status, await response.text())
  }
  const remove = async actor => {
    const url = path(actor)
    const result = await page.request.delete(url + '?review=' + (await send(url + '/removal')).review)
    assert.ok(result.ok(), await result.text())
    assert.equal((await page.request.get(url)).status(), 404)
  }
  const peer = await device({})
  const contender = { ...first, name: '乙版', request_id: crypto.randomUUID() }
  const media = () => readdirSync(join(output, 'media')).sort()
  const baseline = media().length
  // 在隔离库锁住来源，直到两个独立请求都已进入同一行的锁队列。
  const gate = spawn(process.env.CANVAS_TEST_PYTHON, ['-u', '-c', `
import os, pymysql, sys, time
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ['CANVAS_BROWSER_DATABASE_URL'])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                     password=unquote(url.password or ''), database=url.path[1:]) as db:
    with db.cursor() as cur:
        cur.execute("SELECT id FROM actors WHERE id=%s FOR UPDATE", (sys.argv[1],))
        assert cur.fetchone()
        print("locked")
        for _ in range(200):
            cur.execute("""SELECT COUNT(DISTINCT requesting_thread_id)
                           FROM performance_schema.data_lock_waits w
                           JOIN performance_schema.data_locks l ON w.requesting_engine_lock_id=l.engine_lock_id
                           WHERE l.object_schema=DATABASE() AND l.object_name='actors'""")
            if cur.fetchone()[0] == 2:
                break
            time.sleep(.05)
        else:
            raise RuntimeError("two waiting publishers required")
`, local.id], { stdio: ['ignore', 'pipe', 'inherit'] })
  const released = once(gate, 'exit')
  const ready = await Promise.race([once(gate.stdout, 'data'), released])
  assert.equal(String(ready[0]).trim(), 'locked')
  const pending = Promise.all([page.request.post(publish, { data: first }), peer.request.post(publish, { data: contender })])
  assert.equal((await released)[0], 0)
  const responses = await pending
  console.log('two blocked publishers', responses.map(r => r.status()))
  assert.deepEqual(responses.map(r => r.status()).sort(), [201, 409])
  const draft = responses[0].ok() ? first : contender
  // 丢弃成功正文，从已落库状态核对重试。
  const library = (await send(actors)).items
  assert.equal(library.length, 1)
  const [copy] = library
  assert.equal(copy.name, draft.name)
  assert.equal((await send(publish, draft)).id, copy.id)
  assert.equal((await send(path(local))).library_copy_id, copy.id)
  assert.equal(media().length, baseline + 1)
  const alternate = await send(actors, { id: crypto.randomUUID(), name: '换人', project_id: project.id })
  await reject(path(alternate) + '/publish-to-library', draft)
  await reject(publish, { ...draft, name: '改名' })
  await reject(publish, { ...draft, expected_profile_images: [] })
  await reject(publish, { ...draft, request_id: 'bad' }, 422)
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '乙项目', style: '真人都市' })
  const endpoint = actors + '/image-source'
  const imported = { id: crypto.randomUUID(), project_id: other.id, name: '初版', source_id: copy.id,
    expected_actor_fields: {}, expected_profile_images: [snapshot((await rows(copy))[0])] }
  const again = { ...imported, id: crypto.randomUUID(), name: '新版', reimport_actor: true }
  for (const data of [imported, again]) {
    const response = await peer.request.post(endpoint, { data })
    assert.ok(response.ok(), String(response.status()))
    await response.dispose()
  }
  await reject(endpoint, { ...imported, project_id: project.id })
  await reject(endpoint, { ...again, name: '新名字' })
  await reject(endpoint, { ...again, expected_profile_images: [] })
  for (const data of [imported, again]) assert.equal((await send(endpoint, data)).id, data.id)
  const stored = media()
  assert.equal(stored.length, baseline + 3)
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id, other.id] })
  await reject(publish, draft, 403)
  await reject(endpoint, imported, 403)
  await send(controls, { subject: ['default', 'admin'] })
  const renamed = await page.request.patch(path(copy), { data: { name: '已改', expected_settings: { name: copy.name } } })
  assert.ok(renamed.ok(), await renamed.text())
  assert.equal((await send(publish, draft)).name, '已改')
  await remove(imported)
  await reject(endpoint, imported, 404)
  await remove(copy)
  await reject(publish, draft)
  assert.deepEqual(media(), stored)
  const fresh = { ...draft, request_id: crypto.randomUUID() }
  const replacement = await send(publish, fresh)
  assert.notEqual(replacement.id, copy.id)
  await reject(publish, draft)
  await reject(endpoint, imported, 404)
  assert.equal((await send(endpoint, again)).id, again.id)
  assert.equal((await send(path(again))).source_id, null)
  assert.equal((await send(path(local))).library_copy_id, replacement.id)
  assert.deepEqual((await send(actors)).items.map(row => row.id), [replacement.id])
  assert.deepEqual((await send(actors + '?project_id=' + other.id)).items.map(row => row.id), [again.id])
  assert.equal(media().length, baseline + 4)
  // 无标识旧客户端只能找回完全相同的提交，改用新标识才能再次入库。
  await remove(replacement)
  const legacy = { ...draft, request_id: undefined }
  const prior = await send(publish, legacy)
  assert.equal((await send(publish, legacy)).id, prior.id)
  await remove(prior)
  await reject(publish, legacy)
  assert.equal(media().length, baseline + 5)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
