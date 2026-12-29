import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import { runCasting } from './produceCasting.mjs'

export async function produceCasting(context) {
  const { page, read, send, api, controls, canvasUrl, target, cv, rec, callsBefore, tasksBefore, young, old, list } = context
  await page.setViewportSize({ width: 1920, height: 1200 })
  const endpoint = path => canvasUrl.replace('?', path + '?')
  const plan = await read(target)
  assert.equal(rec.canvas_revision, cv.revision)
  assert.equal(rec.revision, plan.revision)
  assert.equal(callsBefore.analysis_calls.length, 1)
  assert.equal(callsBefore.media_calls.length, context.librarySource ? 0 : 1)
  const identities = ['left', 'right'].map(id => plan.production_objects.find(o =>
    o.uses.some(u => u.participant_id === id && u.character_id === young.character_id)))
  assert.deepEqual(identities.map(o => o.name), ['林渡', '阿青'])
  assert.notEqual(identities[0].source_id, identities[1].source_id)
  const [{ shot_id, position }] = plan.still_positions
  const entry = rec.added.find(r => r.shot_id === shot_id)
  const shot = cv.document.cards.find(c => c.id === entry.card_id)
  const card = shot.productions.find(p => p.position_id === position.position_id).model_card_id
  const modelOf = state => state.document.cards.find(c => c.id === card)
  const basis = cv.document.fixed_source.shot_basis[shot.id]
  for (const [id, member] of [['young', young], ['old', old]]) {
    const row = basis.appearances.find(r => r.participant_id === id)
    assert.equal(row.reference_file_id, member.file_id)
    assert.equal(row.casting.character_id, member.character_id)
    console.log(id, member.character_id, member.file_id)
  }
  assert.deepEqual(modelOf(cv).input_bindings, [])
  const source = card_id => ({ canvas_id: cv.id, card_id, port_id: 'image', position: 0 })
  const tasks = api + '/api/v1/film/tasks'
  let previous = [], media = callsBefore.media_calls, expectedTasks = tasksBefore
  const passive = async () => {
    const now = await read(controls)
    for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_posts'])
      assert.deepEqual(now[key], callsBefore[key])
    assert.deepEqual(now.media_calls, media)
    assert.deepEqual(await read(target), plan)
  }
  for (const unique of [false, true]) {
    const state = await read(canvasUrl)
    const { document } = state
    const model = modelOf(state)
    model.model_id = 'story-image-model'
    const text = '对白提及阿青，林渡取景'
    model.prompt = { segments: [{ kind: 'text', id: crypto.randomUUID(), text }] }
    model.input_bindings = []
    if (!unique) {
      for (const [id, type, angle, file] of [
        ['boy', 'character', '门左', young], ['elder', 'character', '门右', old],
        ['original', 'character', '原创', young], ['gate', 'place', '正面', old], ['watch', 'prop', '正面', young],
      ]) {
        const image = { id: id + '-image', type: 'content.image', file_id: file.file_id }
        document.cards.push(image, { id, type: 'reference.' + type, name: '林渡', angle,
          image_binding: { file_id: file.file_id, source: source(image.id) } })
        for (const [from, to, port] of [[image.id, id, 'image_source'], [id, card, 'image']]) {
          const edge = { id: crypto.randomUUID(), source_card: from, source_port: 'image', target_card: to, target_port: port }
          document.edges.push(edge)
          const ports = document.input_order[to] ??= {}
          const order = ports[port] ??= []
          order.push(edge.id)
        }
      }
    } else {
      for (const c of document.cards) if (['elder', 'original', 'gate', 'watch'].includes(c.id)) delete c.image_binding
    }
    await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: state.revision, document }, 'PUT')
    await page.goto(list)
    await page.getByRole('link', { name: '打开画布', exact: true }).click()
    await page.waitForURL('**/canvases/' + cv.id)
    const detail = await openCanvasCard(page, card)
    const input = detail.getByRole('textbox', { name: '模型正文' })
    const plain = await read(endpoint('/precheck'), { card_id: card })
    assert.equal(plain.input.text, text)
    assert.deepEqual(plain.input.media, [])
    await input.fill(text + '@林渡')
    const options = page.getByRole('listbox', { name: '引用候选' })
    const token = unique ? '@林渡（人物·门左）' : '@林渡（人物·门右）'
    const choice = options.getByRole('option', { name: token, exact: true })
    await options.waitFor()
    console.log('同名', await options.innerText())
    await choice.waitFor()
    assert.equal(await options.locator('[role=option]:enabled').count(), unique ? 1 : 5)
    if (!unique) {
      for (const label of ['人物·门左', '人物·门右', '人物·原创', '场所·正面', '道具·正面'])
        await options.getByRole('option', { name: '@林渡（' + label + '）', exact: true }).waitFor()
    }
    assert.equal(await input.locator('.generation-prompt-token').count(), 0)
    assert.deepEqual(modelOf(await read(canvasUrl)).input_bindings, [])
    assert.deepEqual((await read(endpoint('/runtime'))).runs, previous)
    await passive()
    await choice.click()
    const selected = unique ? 'boy' : 'elder'
    let ready
    for (let n = 0; n < 80; n++) {
      ready = await read(canvasUrl)
      if (modelOf(ready).input_bindings.length) break
      await page.waitForTimeout(150)
    }
    assert.deepEqual(modelOf(ready).input_bindings.map(b => b.source.card_id), [selected])
    const result = await runCasting({ ...context, endpoint, shot, model, position, ready, previous, media,
      members: [unique ? young : old], prompt: text + 'image 1\n人物·林渡 = image 1（' + (unique ? '门左' : '门右') + '）',
      beforeRun: async () => {
        await passive()
        assert.deepEqual(await read(tasks), expectedTasks)
      } })
    const mapping = result.runs.at(-1).nodes[0].basis.input.mapping
    assert.deepEqual(mapping.map(m => m.source?.card_id ?? m.object_id), [selected, selected])
    previous = result.runs
    media = result.media
    expectedTasks = await read(tasks)
    await passive()
  }
}
