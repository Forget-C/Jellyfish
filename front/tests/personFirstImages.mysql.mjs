import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { queuedWrites } from './personLockRace.mjs'
import { assignActor } from './lookConfirmations.mjs'

const record = (...event) => process.stdout.write(JSON.stringify(event) + '\n')
process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a6_t10-', port: 28610, apiPort: 29610, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const clients = await Promise.all([device({ viewport: { width: 1440, height: 900 } }), device()])
  const [page, peer] = clients
  const [send, read] = clients.map(tab => storyboardRequests(tab, api + '/test/runtime-controls').send)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '首图', style: '真人都市' })
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id: project.id, name,
  })
  const verify = (rows, members, primary, defaults) => {
    assert.deepEqual(rows.map(i => i.id).sort(), members.map(i => i.id).sort())
    assert.deepEqual(rows.filter(i => i.is_primary).map(i => i.id), [primary.id])
    assert.deepEqual(rows.filter(i => i.is_view_default).map(i => i.id).sort(), defaults.map(i => i.id).sort())
    record(rows.map(i => [i.id, i.view_angle, i.is_primary, i.is_view_default]))
  }
  for (const reverse of [false, true]) {
    const suffix = reverse ? '乙' : '甲'
    const actor = await create('actor', '江涛' + suffix)
    const role = await create('character', '林渡' + suffix)
    const entity = studio + '/entities/character/' + role.id
    const looks = entity + '/looks'
    const pending = await send(looks + '/prepare', { name: '夜班', request_id: crypto.randomUUID() })
    const profile = studio + '/entities/actor/' + actor.id
    const photos = profile + '/images'
    const target = looks + '/' + pending.id
    const [left, right] = reverse ? [1, 0] : [0, 1]
    let pinned
    for (const kind of ['actor', 'character']) {
      const portrait = kind === 'actor'
      const id = portrait ? actor.id : role.id
      const rows = async () => portrait ? (await read(photos)).items.filter(i => i.file_id)
        : (await read(looks + '?include_pending=true')).find(i => i.id === pending.id).images
      assert.deepEqual(await rows(), [])
      const inputs = []
      for (const color of ['red', 'gold', 'green', 'blue', 'purple']) {
        await peer.setContent('<body style="background:' + color + '">' + kind + suffix)
        const buffer = await peer.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } })
        const file = { name: color + '.png', mimeType: 'image/png', buffer }
        const response = await peer.request.post(portrait ? studio + '/files/upload' : looks + '/uploads', {
          multipart: portrait ? { project_id: project.id, file } : { file },
        })
        assert.ok(response.ok(), await response.text())
        const { data } = await response.json()
        inputs.push({ buffer, key: portrait ? data.id : data })
      }
      const append = (client, index) => async () => {
        const { key } = inputs[index]
        const view_angle = index === 4 ? 'UNKNOWN' : 'FRONT'
        const response = await clients[client].request.post(portrait ? photos : target + '/uploads', {
          data: portrait ? { file_id: key, view_angle } : { images: [{ upload_id: key, view_angle }] },
        })
        assert.ok(response.ok(), await response.text())
        const { data } = await response.json()
        const row = portrait ? data : data.images.find(i => i.id === key)
        assert.equal(portrait ? row.file_id : row.id, key)
        record(kind, id, client, response.status(), row.id, row.file_id, row.is_primary, row.is_view_default)
        return row
      }
      const [first, second] = await queuedWrites(kind, id, append(left, left), append(right, right))
      assert.ok(first.is_primary && first.is_view_default && !second.is_primary && !second.is_view_default)
      verify(await rows(), [first, second], first, [first])
      const member = row => (portrait ? photos : target + '/images') + '/' + row.id
      const choose = (row, field) => portrait
        ? send(member(row), { ['is_' + field]: true, expected_choice: {
          file_id: row.file_id, view_angle: 'FRONT', [field]: first.id,
        } }, 'PATCH')
        : send(member(row) + '/selection/' + field.replace('_', '-'), {
          expected_angle: 'FRONT', expected_image_id: first.id,
        }, 'PUT')
      const race = async (row, field, index) => {
        const operations = [() => choose(row, field), append(1, index)]
        const receipts = await queuedWrites(kind, id, operations[left], operations[right])
        return receipts[right]
      }
      const third = await race(second, 'primary', 2)
      verify(await rows(), [first, second, third], second, [first])
      if (portrait) {
        await assignActor(send, entity, actor.id)
        pinned = await send(looks + '/from-profile', {
          name: '工装', request_id: crypto.randomUUID(), actor_id: actor.id,
          profile_image_id: third.id, file_id: third.file_id,
        })
        assert.equal(pinned.images[0].actual_actor.profile_image_id, third.id)
        await send(profile, { hair: '短发', expected_settings: { hair: actor.hair } }, 'PATCH')
      }
      const fourth = await race(third, 'view_default', 3)
      const unknown = await append(0, 4)()
      const all = [first, second, third, fourth, unknown]
      verify(await rows(), all, second, [third])
      if (portrait) {
        await send(member(first), { view_angle: 'LEFT', expected: {
          file_id: first.file_id, view_angle: 'FRONT', source_default: third.id, target_default: null,
        } }, 'PATCH')
      } else {
        await send(member(first) + '/angle', { expected_angle: 'FRONT', view_angle: 'LEFT',
          previous_default_id: third.id, destination_default_id: null }, 'PUT')
      }
      verify(await rows(), all, second, [third, first])
      const path = member(fourth)
      const review = portrait ? '?review=' + (await read(path + '/removal')).review : ''
      assert.ok((await peer.request.delete(path + review)).ok())
      await page.goto(origin + '/projects/' + project.id + '?tab=' + (portrait ? 'actors' : 'roles'))
      const click = name => page.getByRole('button', { name, exact: true }).click()
      await click(portrait ? actor.name : role.name)
      const final = await rows()
      verify(final, [first, second, third, unknown], second, [third, first])
      assert.equal(final.find(i => i.id === first.id).view_angle, 'LEFT')
      assert.equal(final.find(i => i.id === unknown.id).view_angle, 'UNKNOWN')
      if (portrait) {
        await click('预览正面图片 ' + third.id)
        await click('查看多角度图片')
        await page.getByRole('button', { name: '设为正面默认图 ' + second.id, exact: true }).waitFor()
      } else {
        await click('定妆照')
        await page.locator('button[aria-pressed]').filter({ hasText: pending.name }).click()
        const group = row => page.getByRole('group', { name: /图片 \d+$/ }).nth(final.findIndex(i => i.id === row.id))
        await group(second).getByText('主图', { exact: true }).waitFor()
        await group(third).getByText('视角默认', { exact: true }).waitFor()
      }
      for (const row of final) {
        const input = inputs.find(i => i.key === (portrait ? row.file_id : row.id))
        const file = studio + '/files/' + row.file_id
        assert.deepEqual(await (await peer.request.get(file + '/download')).body(), input.buffer)
        assert.ok((await read(file)).asset_locations.some(loc => (portrait ? loc.image_id : loc.look_image_id) === row.id))
      }
    }
    assert.equal((await read(profile)).hair, '短发')
    assert.equal((await read(entity)).default_actor_id, actor.id)
    assert.deepEqual((await read(looks)).find(i => i.id === pinned.id).images, pinned.images)
    record('pinned', pinned.id, pinned.images[0].file_id)
  }
} finally {
  await cleanup()
}
