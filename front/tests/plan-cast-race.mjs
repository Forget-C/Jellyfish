import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

export async function interleave({ page, send, read, controls, count, prompt, fixed, plan, character, usual, twin, candidate, looks, target, device }) {
  const other = storyboardRequests(await device()).send
  const calls = async () => (await send(controls)).media_calls
  for (let n = 0; n < 100 && (await calls()).length === count; n++) await page.waitForTimeout(100)
  assert.equal((await calls()).at(-1).body.prompt, prompt)
  const { look_photo, ...base } = fixed.request().postDataJSON()
  const use = row => row.production_objects.flatMap(o => o.uses).find(u => u.participant_id === 'young')
  const original = use(plan).look_photo
  assert.ok(look_photo)
  const location = { scene_id: 'home', participant_id: 'young', item_id: 'return', character_id: original.character_id }
  const local = (scope, actor) => ({
    ...base, revision: plan.revision, local_cast: { ...location, scope, inherit: false, actor_id: actor.id },
  })
  const save = async data => {
    plan = await send(fixed.url(), data, 'PUT')
    assert.deepEqual(await read(fixed.url()), plan)
    assert.deepEqual(use(plan).look_photo, original)
  }
  const change = (from, to) => other(character + '/default-actor', { expected_actor_id: from.id, actor_id: to.id }, 'PUT')
  const stale = local('scene', usual)
  await save(local('scene', twin))
  await save(local('action', usual))
  await assert.rejects(send(fixed.url(), stale, 'PUT'), /409/)
  assert.deepEqual(await read(fixed.url()), plan)
  await save(local('action', twin))
  await save(local('scene', candidate))
  await change(usual, twin)
  await assert.rejects(change(usual, candidate), /409/)
  assert.equal((await read(character)).default_actor_id, twin.id)
  assert.equal(use(plan).scene_cast.actor_id, candidate.id)
  assert.equal(use(plan).action_cast.actor_id, twin.id)
  console.log(JSON.stringify({ plan, original }))
  const left = target.images.filter(i => i.view_angle === 'LEFT')
  const old = left.find(i => i.is_view_default)
  const next = left.find(i => !i.is_view_default)
  const select = id => other(looks + '/' + target.id + '/images/' + id + '/selection/view-default', {
    expected_angle: 'LEFT', expected_image_id: old.id,
  }, 'PUT')
  const updated = await select(next.id)
  await assert.rejects(select(old.id), /409/)
  assert.deepEqual((await read(looks)).find(row => row.id === target.id).images, updated.images)
  assert.deepEqual(updated.images.filter(i => i.is_primary).map(i => i.id), [original.look_image_id])
  assert.deepEqual(updated.images.filter(i => i.is_view_default).map(i => i.id).sort(), [original.look_image_id, next.id].sort())
  target.images = updated.images
  await send(controls, { media_hold: false })
  return plan
}
