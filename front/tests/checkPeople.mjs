import assert from 'node:assert/strict'
import { assignActor, editLook } from './lookConfirmations.mjs'

export async function checkPeople({ send, page, studio, inventory, project_id, role, side, look }) {
  const other = crypto.randomUUID()
  await send(studio + '/projects', { id: other, name: '乙', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = (name, project_id) => send(actors, { id: crypto.randomUUID(), name, project_id })
  const a = await actor('江涛', project_id)
  const foreign = await actor('江涛', other)
  const library = await actor('江涛', null)
  const b = await actor('张晨', project_id)
  const text = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id, name: '纯文字', description: '人工说明', default_actor_id: a.id,
  })
  await send(actors + '/' + a.id + '/images', { file_id: side.file_id, view_angle: 'RIGHT' })
  const suite = role + '/looks/' + look.id
  await editLook(send, suite, { description: '手工造型' })
  const staged = await page.request.post(role + '/looks/uploads', { multipart: {
    file: { name: 'back.png', mimeType: 'image/png', buffer: await page.screenshot() },
  } })
  assert.ok(staged.ok(), await staged.text())
  const added = await send(suite + '/uploads', {
    images: [{ upload_id: (await staged.json()).data, view_angle: 'BACK' }],
  })
  const back = added.images.find(item => item.view_angle === 'BACK')
  await send(suite + '/images/' + back.id + '/actor', { actor_id: b.id }, 'PUT')
  const read = (id = project_id) => JSON.parse(inventory('default', undefined, id)).people
  const current = await send(role)
  const snapshot = () => Promise.all([role, role + '/images', role + '/looks', actors + '/' + a.id,
    actors + '/' + a.id + '/images', actors + '/' + b.id + '/images'].map(url => send(url)))
  for (const cast of [null, a.id, b.id]) {
    if (cast) await assignActor(send, role, cast)
    if (cast === a.id) await send(suite + '/images/' + look.images[0].id + '/actor', { actor_id: a.id }, 'PUT')
    const before = await snapshot()
    const people = read()
    assert.ok(people)
    assert.deepEqual(read(), people)
    assert.deepEqual(await snapshot(), before)
    assert.deepEqual(people.actors.map(item => item.id).sort(), [library.id, a.id, b.id].sort())
    assert.equal(people.actors.find(item => item.id === library.id).project_id, null)
    assert.equal(people.actors.find(item => item.id === a.id).details_editable, false)
    const photos = people.photos.filter(item => item.actor_id === a.id && item.file_id)
    assert.equal(photos.length, 1)
    assert.equal(photos[0].file_id, side.file_id)
    assert.equal(photos[0].is_primary, true)
    assert.equal(photos[0].is_view_default, true)
    assert.equal(photos[0].view_angle, 'RIGHT')
    const person = people.characters.find(item => item.id === current.id)
    assert.equal(person.actor_id, cast)
    assert.equal(person.status, cast ? 'selected' : 'unselected')
    assert.equal(people.characters.find(item => item.id === text.id).actor_id, a.id)
    assert.ok(person.review_fields.includes('description'))
    const work = people.looks.find(item => item.id === look.id)
    assert.ok(work.review_fields.includes('description'))
    assert.equal(people.images.find(item => item.id === back.id).actual_actor_id, b.id)
    assert.equal(people.images.find(item => item.id === look.images[0].id).actual_actor_id, cast ? a.id : null)
  }
  assert.deepEqual(read(other).actors.map(item => item.id).sort(), [library.id, foreign.id].sort())
}
