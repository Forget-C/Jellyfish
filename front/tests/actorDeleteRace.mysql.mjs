import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, device, output, cleanup } = await storyRuntime({
  prefix: 's05a2_t42-', port: 38442, apiPort: 39442, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const peer = await device({})
  const controls = api + '/test/runtime-controls'
  const path = actor => actors + '/' + actor.id
  const images = actor => path(actor) + '/images'
  const rows = async actor => (await send(images(actor))).items.filter(row => row.file_id)
  const create = (name, project_id) => send(actors, { name, project_id, id: crypto.randomUUID() })
  const file = photo => studio + '/files/' + photo.file_id
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64',
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const snapshot = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })

  // 依次观察两个独立事务排队，禁止用定时延迟推断先后。
  async function compete(label, actor, target, url, data, deleteFirst) {
    const review = (await send(target + '/removal')).review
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
        for count in (1, 2):
            for _ in range(200):
                cur.execute("""SELECT COUNT(DISTINCT requesting_thread_id)
                               FROM performance_schema.data_lock_waits w
                               JOIN performance_schema.data_locks l ON w.requesting_engine_lock_id=l.engine_lock_id
                               WHERE l.object_schema=DATABASE() AND l.object_name='actors'""")
                if cur.fetchone()[0] == count:
                    print(count)
                    break
                time.sleep(.05)
            else:
                raise RuntimeError(f"missing waiter {count}")
`, actor.id], { stdio: ['ignore', 'pipe', 'inherit'] })
    const released = once(gate, 'exit')
    const wait = async expected => {
      const [line] = await Promise.race([once(gate.stdout, 'data'), released])
      assert.equal(String(line).trim(), expected)
    }
    const write = () => page.request.post(url, { data })
    const remove = () => peer.request.delete(target + '?review=' + review)
    await wait('locked')
    const first = deleteFirst ? remove() : write()
    await wait('1')
    const second = deleteFirst ? write() : remove()
    await wait('2')
    assert.equal((await released)[0], 0)
    const [added, removed] = await Promise.all(deleteFirst ? [second, first] : [first, second])
    console.log(label, deleteFirst ? 'delete first' : 'write first', 'waiters 1→2', added.status(), removed.status(),
      added.ok() ? '' : await added.text(), removed.ok() ? '' : await removed.text())
    assert.equal(removed.status(), deleteFirst || ['copy', 'update'].includes(label) ? 200 : 409)
    const rejected = { copy: 404, borrow: 400, share: 404, update: 409, target: 409 }
    assert.equal(added.status(), deleteFirst ? rejected[label] : ['update', 'target'].includes(label) ? 200 : 201)
    return (await added.json()).data
  }

  async function check(photo, owners, count = owners.length) {
    const detail = await send(file(photo))
    assert.equal(detail.usage_count, count)
    assert.deepEqual(Object.keys(detail.projects), owners[0]?.[0].project_id ? [project.id] : [])
    if (count) assert.equal((await peer.request.delete(file(photo))).status(), 409)
    for (const [actor, member] of owners) {
      assert.ok(detail.asset_locations.some(loc => loc.asset_id === actor.id &&
        loc.image_id === member.id && loc.project_id === actor.project_id))
      assert.deepEqual((await rows(actor)).map(snapshot), [snapshot(member)])
      assert.ok(member.is_primary && member.is_view_default)
    }
    assert.deepEqual(await (await peer.request.get(file(photo) + '/download')).body(), buffer)
  }
  const media = () => readdirSync(output + '/media').sort()
  const expected = media()
  for (const label of ['update', 'target', 'copy', 'borrow', 'share']) {
    for (const deleteFirst of [false, true]) {
      const source = await create(label + deleteFirst)
      const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
        file: { name: 'red.png', mimeType: 'image/png', buffer },
      } })
      const photo = await send(images(source), { file_id: (await uploaded.json()).data.id, view_angle: 'FRONT' })
      expected.push(photo.file_id + '.png')
      await check(photo, [[source, photo]])
      const draft = { id: crypto.randomUUID(), project_id: project.id, source_id: source.id,
        name: '项目副本' + source.name, expected_actor_fields: {}, expected_profile_images: [snapshot(photo)] }
      const endpoint = actors + '/image-source'
      const absent = async url => assert.equal((await peer.request.get(url)).status(), 404)
      if (label === 'copy') {
        const result = await compete(label, source, path(source), endpoint, draft, deleteFirst)
        await absent(path(source))
        await check(photo, [])
        if (deleteFirst) await absent(path(draft))
        else {
          assert.equal(result.id, draft.id)
          const copy = await send(path(draft))
          const [member] = await rows(copy)
          assert.notEqual(member.file_id, photo.file_id)
          assert.notEqual(member.id, photo.id)
          expected.push(member.file_id + '.png')
          await check(member, [[copy, member]])
        }
      } else if (label === 'borrow') {
        const characters = studio + '/entities/character'
        const role = { id: crypto.randomUUID(), project_id: project.id, name: '私密角色' + deleteFirst,
          references: [{ role: 'identity', source_kind: 'actor', source_id: source.id,
            source_image_id: photo.id, file_id: photo.file_id, view_angle: photo.view_angle }] }
        const member = images(source) + '/' + photo.id
        await compete(label, source, member, characters, role, deleteFirst)
        if (deleteFirst) {
          await absent(characters + '/' + role.id)
          assert.deepEqual(await rows(source), [])
          await check(photo, [])
        } else {
          assert.equal((await send(characters + '/' + role.id)).references[0].source_image_id, photo.id)
          await check(photo, [[source, photo]], 2)
          assert.ok((await send(file(photo))).asset_locations.some(loc =>
            loc.asset_id === role.id && loc.project_id === project.id && loc.source_image_id === photo.id))
          await send(controls, { subject: ['default', 'admin'], denied_projects: [project.id] })
          const hidden = await send(file(photo))
          assert.equal(hidden.usage_count, null)
          const scope = await send(member + '/removal')
          assert.deepEqual(scope.blockers, ['素材仍被业务使用'])
          const denied = await peer.request.delete(member + '?review=' + scope.review)
          assert.equal(denied.status(), 409)
          const info = JSON.stringify([hidden, scope, await denied.json()])
          for (const text of [project.id, project.name, role.id, role.name]) assert.ok(!info.includes(text))
          await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
        }
      } else if (label === 'share') {
        const target = await create('同库共用' + deleteFirst)
        const added = await compete(label, target, path(target), images(target), { file_id: photo.file_id, view_angle: 'FRONT' }, deleteFirst)
        if (deleteFirst) await absent(path(target))
        await check(photo, deleteFirst ? [[source, photo]] : [[source, photo], [target, added]])
      } else {
        await send(path(source), { hair: '短发', expected_settings: { hair: source.hair } }, 'PATCH')
        const target = await send(endpoint, { ...draft, expected_actor_fields: { hair: '短发' }, expected_profile_images: [] })
        await send(path(source), { hair: '卷发', expected_settings: { hair: '短发' } }, 'PATCH')
        const data = { request_id: crypto.randomUUID(), target_id: target.id, expected_source: { hair: '卷发' },
          expected_target: { hair: target.hair }, values: { hair: '卷发' }, retained_images: [],
          append_images: [snapshot(photo)], display_choices: [] }
        const removeTarget = label === 'target'
        await compete(label, removeTarget ? target : source, removeTarget ? path(target) : images(source) + '/' + photo.id,
          path(source) + '/update-library-copy', data, deleteFirst)
        await check(photo, removeTarget ? [[source, photo]] : [])
        if (!removeTarget) assert.deepEqual(await rows(source), [])
        if (removeTarget && deleteFirst) await absent(path(target))
        else {
          const current = await send(path(target))
          assert.equal(current.hair, deleteFirst ? target.hair : '卷发')
          if (deleteFirst) assert.deepEqual(await rows(target), [])
          else {
            const [member] = await rows(target)
            assert.notEqual(member.file_id, photo.file_id)
            expected.push(member.file_id + '.png')
            await check(member, [[target, member]])
          }
        }
      }
      assert.deepEqual(media(), expected.sort())
    }
  }
} finally {
  await cleanup()
}
