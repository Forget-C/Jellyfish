import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runCasting } from './produceCasting.mjs'

// 显式绑定出镜图，检查后只撤下手工输入，交付撤销另行执行。
export function windowShoot({ page, read, send, studio, canvasUrl, controls, api, list, young, buffers, callsBefore, librarySource, actor, target }) {
  const endpoint = path => canvasUrl.replace('?', path + '?')
  const tasksUrl = api + '/api/v1/film/tasks'
  let history
  async function take(right, previewOnly = false) {
    const cv = await read(canvasUrl)
    const tasks = await read(tasksUrl)
    const plan = await read(target)
    const [{ shot_id, position }] = plan.still_positions
    const entry = plan.first_delivery.added.find(r => r.shot_id === shot_id)
    assert.equal(entry.scene_id, 'mirror')
    const videos = (plan.video_positions ?? []).filter(v => v.shot_id === shot_id)
    assert.deepEqual([...entry.position_ids].sort(), [position.position_id, ...videos.map(v => v.position.position_id)].sort())
    const document = structuredClone(cv.document)
    const shot = document.cards.find(c => c.id === entry.card_id)
    const owner = shot.productions.find(p => p.position_id === position.position_id)
    assert.equal(owner.position_id, position.position_id)
    const model = document.cards.find(c => c.id === owner.model_card_id)
    assert.equal(model.type, 'model.image')
    assert.deepEqual(model.input_bindings, [])
    model.model_id = 'story-image-model'
    const basis = document.fixed_source.shot_basis[shot.id]
    assert.equal(basis.shot.id, shot_id)
    const expected = [
      ['left', '递表者', '窗左', '手势', young],
      ['right', '接表者', '窗右', '表情', right],
    ]
    const order = []
    for (const [id, name, place, purpose, member] of expected) {
      const row = basis.appearances.find(a => a.participant_id === id)
      assert.deepEqual([row.name, row.position, row.look_name, row.item_id], [name, place, '青衣', 'pass'])
      assert.equal(row.casting.character_id, member.character_id)
      if (id === 'left') assert.equal(row.casting.actor_name, '林雨')
      else assert.equal(row.casting.actor_id, actor.id)
      const { photo } = row.casting
      assert.deepEqual([photo.look_image_id, photo.file_id, photo.purpose, photo.order],
        [member.id, member.file_id, purpose, order.length + 1])
      assert.equal(row.reference_file_id, member.file_id)
      console.log('位置', JSON.stringify(row))
      const image = { id: crypto.randomUUID(), type: 'content.image', file_id: row.reference_file_id }
      document.cards.push(image)
      const edge = { id: crypto.randomUUID(), source_card: image.id, source_port: 'image', target_card: model.id, target_port: 'image' }
      document.edges.push(edge)
      order.push(edge.id)
      const source = { canvas_id: cv.id, card_id: image.id, port_id: 'image', position: 0 }
      model.input_bindings.push({ id, input_port: 'image', source, prompt_owned: true })
      model.prompt.segments.push({ id: crypto.randomUUID(), kind: 'text', text: name + place + purpose },
        { id: crypto.randomUUID(), kind: 'reference', binding_id: id, source })
    }
    document.input_order[model.id] = { image: order }
    await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: cv.revision, document }, 'PUT')
    const ready = await read(canvasUrl)
    assert.equal(callsBefore.analysis_calls.length, 1)
    assert.equal(callsBefore.media_calls.length, librarySource ? 0 : 1)
    const result = await runCasting({ page, read, studio, list, cv, model, shot, position, ready, endpoint, controls, buffers,
      members: [young, right], prompt: '递表者窗左手势image 1接表者窗右表情image 2',
      media: history?.media ?? callsBefore.media_calls, previous: history?.runs, previewOnly,
      beforeRun: async () => assert.deepEqual(await read(tasksUrl), tasks) })
    await page.goto(list)
    await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: ready.revision, document: cv.document }, 'PUT')
    assert.deepEqual((await read(canvasUrl)).document, cv.document)
    assert.deepEqual(await read(target), plan)
    return result
  }

  return {
    async preview(previous) {
      history = previous
      await take(young, true)
    },
    async shoot(photo) {
      assert.notDeepEqual(buffers.get(young.id), buffers.get(photo.look_image_id))
      history = await take({ ...young, id: photo.look_image_id, file_id: photo.file_id })
      const changed = await read(studio + '/files/' + photo.file_id)
      assert.equal(changed.canvas_locations.length, 1)
      console.log('撤销前', JSON.stringify(changed.canvas_locations))
      history.tasks = await read(tasksUrl)
      return history
    },
    async retake() {
      assert.deepEqual((await read(endpoint('/runtime'))).runs, history.runs)
      assert.deepEqual(await read(tasksUrl), history.tasks)
      assert.deepEqual((await read(controls)).media_calls, history.media)
      const final = await take(young)
      assert.equal(final.runs.length, 2)
      assert.deepEqual(final.runs[0].nodes[0].basis.input, history.runs[0].nodes[0].basis.input)
      const current = await read(controls)
      assert.deepEqual(current.media_calls, final.media)
      for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_posts'])
        assert.deepEqual(current[key], callsBefore[key])
      assert.deepEqual(await read(endpoint('/run-receipt'), history.command), history.receipt)
      const result = await page.request.get(studio + '/files/' + history.file + '/download')
      assert.equal(createHash('sha256').update(await result.body()).digest('hex'), history.digest)
    },
  }
}
