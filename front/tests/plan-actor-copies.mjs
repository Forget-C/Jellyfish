import assert from 'node:assert/strict'

export async function createActorCopies({ studio, send, read }) {
  const url = studio + '/entities/actor'
  const name = '江涛·海岸医院急诊室夜班护士长特别出演'
  const fields = { hair: '黑色短卷发' }
  const library = await send(url, { id: crypto.randomUUID(), name, ...fields })
  const actors = []
  for (const copyName of [name, name + '·替身']) {
    const copy = await send(url + '/image-source', {
      id: crypto.randomUUID(), project_id: 'canvas-project', name: copyName,
      source_id: library.id, expected_actor_fields: fields, reimport_actor: actors.length > 0,
    })
    const fresh = await read(url + '/' + copy.id)
    assert.deepEqual([fresh.name, fresh.project_id, fresh.source_id], [copyName, 'canvas-project', library.id])
    actors.push(fresh)
  }
  const source = await read(url + '/' + library.id)
  assert.equal(source.name, name)
  assert.ok(!source.project_id)
  assert.equal(new Set([library.id, ...actors.map(actor => actor.id)]).size, 3)
  console.log('library', library.id, actors.map(({ id, name, source_id }) => ({ id, name, source_id })))
  return { library, actors }
}
