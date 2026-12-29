import { verifySelectedOriginal } from './selectedOriginal.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 两个视频位置来自本次首交。按出镜依据手工接入素材，既有图片运行留在同一张画布。

export async function castingVideos({ page, read, send, studio, controls, api, canvasUrl, young, buffers, stunt, movie, imageRun, right, list }) {
  const endpoint = path => canvasUrl.replace('?', path + '?')
  const tasks = api + '/api/v1/film/tasks'
  const cv = await read(canvasUrl)
  const document = structuredClone(cv.document)
  const save = (revision, document) => send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  const runtime = async () => (await read(endpoint('/runtime'))).runs
  const download = async file => (await page.request.get(studio + '/files/' + file + '/download')).body()
  const items = []
  for (const id of ['pass', 'jump']) {
    const jump = id === 'jump'
    const [shotId, basis] = Object.entries(document.fixed_source.shot_basis).find(([, b]) => b.shot.item_ids.includes(id))
    const shot = document.cards.find(c => c.id === shotId)
    const owner = shot.productions.find(p => document.cards.some(c => c.id === p.model_card_id && c.type === 'model.video'))
    const model = document.cards.find(c => c.id === owner.model_card_id)
    assert.equal(model.model_id, 'story-video-model')
    model.model_id = 'cast-video'
    const members = jump ? [stunt] : [young, right]
    const players = basis.shot.staging.players
    if (jump) {
      const [span] = players[0].spans
      assert.deepEqual([span.action, span.performer, span.start_seconds, span.end_seconds, span.reference.file_id],
        ['翻窗', '阿武', 1, 3, stunt.file_id])
    } else assert.deepEqual(players.map(p => [p.interval, p.action]), [['0到4秒', '递表'], ['2到5秒', '接表']])
    const text = jump ? '仅1到3秒阿武翻窗，背影参考' : '窗左 left 0到4秒递表，窗右 right 2到5秒接表'
    model.prompt.segments.push({ id: crypto.randomUUID(), kind: 'text', text })
    const input_port = jump ? 'reference_image' : 'subject_image'
    const order = []
    assert.deepEqual(model.input_bindings, [])
    for (const [index, member] of members.entries()) {
      const image = { id: crypto.randomUUID(), type: 'content.image', file_id: member.file_id }
      document.cards.push(image)
      const edge = { id: crypto.randomUUID(), source_card: image.id, source_port: 'image', target_card: model.id, target_port: input_port }
      document.edges.push(edge)
      order.push(edge.id)
      const source = { canvas_id: cv.id, card_id: image.id, port_id: 'image', position: 0 }
      const binding = { id: crypto.randomUUID(), input_port, source, prompt_owned: jump }
      if (jump) model.prompt.segments.push({ id: crypto.randomUUID(), kind: 'reference', binding_id: binding.id, source })
      else binding.subject_name = players[index].participant_id
      model.input_bindings.push(binding)
    }
    document.input_order[model.id] = { [input_port]: order }
    items.push({ model, owner, shotId, members, jump, prompt: text + (jump ? '[@1]' : '') })
  }
  await save(cv.revision, document)
  await page.goto(list)
  await page.getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + cv.id)
  const baseline = await read(controls)
  for (const [i, item] of items.entries()) {
    const { model, owner, shotId, members, jump, prompt } = item
    const check = await read(endpoint('/precheck'), { card_id: model.id })
    console.log('预检视频', JSON.stringify(check.input), check.diagnostics)
    assert.ok(check.can_run)
    assert.equal(check.input.text, prompt)
    assert.deepEqual(check.input.media.map(m => [m.token, m.file_id]),
      members.map((m, j) => ['@图片' + (j + 1), m.file_id]))
    const { subjects = [], reference_images = [] } = check.input.video_media
    assert.deepEqual(subjects.map(s => [s.name, s.media.map(m => m.file_id)]), jump ? [] : [['left', [young.file_id]], ['right', [right.file_id]]])
    assert.deepEqual(reference_images.map(m => m.file_id), jump ? [stunt.file_id] : [])
    assert.equal((await read(controls)).media_calls.length, baseline.media_calls.length + i)
    const command = { request_id: crypto.randomUUID(), preview_token: check.preview_token }
    const receipt = await send(endpoint('/runs'), command)
    console.log('视频运行', JSON.stringify(receipt))
    assert.equal(receipt.request_id, command.request_id)
    assert.equal(receipt.card_id, model.id)
    assert.equal(receipt.canvas_id, cv.id)
    assert.equal(receipt.production.shot_card_id, shotId)
    assert.equal(receipt.production.position_id, owner.position_id)
    let run
    for (let n = 0; n < 100; n++) {
      run = (await runtime()).find(r => r.id === receipt.run_id)
      if (run?.lifecycle === 'finished') break
      await page.waitForTimeout(200)
    }
    const [node] = run.nodes
    assert.equal(node.status, 'succeeded', node.error_message)
    assert.deepEqual(receipt.task_ids, [node.task_id])
    assert.equal(node.basis.input.text, prompt)
    assert.deepEqual(node.basis.input.video_media, check.input.video_media)
    const { body, path } = (await read(controls)).media_calls.at(-1)
    const png = members.map(m => 'data:image/png;base64,' + buffers.get(m.look_image_id ?? m.id).toString('base64'))
    assert.equal(path, '/ent/v2/reference2video')
    const sent = jump ? prompt : '窗左 [@left] 0到4秒递表，窗右 [@right] 2到5秒接表'
    console.log('实收', path, body.prompt, body.subjects?.map(s => s.name), body.images?.length)
    assert.deepEqual(body, { model: 'viduq3', prompt: sent, aspect_ratio: '16:9', duration: 5, resolution: '720p',
      ...(jump ? { images: png } : { subjects: ['left', 'right'].map((name, j) => ({ name, images: [png[j]] })) }) })
    item.file = node.outputs[0].file_id
    console.log('视频原件', item.file)
    assert.deepEqual(await download(item.file), readFileSync(movie))
    assert.deepEqual(await read(endpoint('/run-receipt'), command), receipt)
  }
  const runs = await runtime()
  const after = await read(controls)
  const taskList = await read(tasks)
  assert.equal(runs.length, 3)
  assert.deepEqual(runs[0], imageRun.runs[0])
  assert.equal(after.media_calls.length, imageRun.media.length + 2)
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(after[key].length, 2)
  const selected = items[0]
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  await drawer.getByRole('button', { name: '镜头选片' }).click()
  const row = drawer.getByRole('button', { name: '试看 · ' + selected.file.slice(0, 8), exact: true }).locator('..')
  await row.getByRole('button', { name: /^选用 / }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const picked = await read(canvasUrl)
  const place = doc => doc.cards.find(c => c.id === selected.shotId).production_positions.find(p => p.position_id === selected.owner.position_id)
  const choice = place(picked.document).selection
  console.log('选片', JSON.stringify(choice), taskList.items.length)
  assert.equal(choice.file_id, selected.file)
  assert.equal(choice.run_id, runs[1].id)
  assert.equal(choice.card_id, selected.model.id)
  const usages = async () => (await read(studio + '/files/' + selected.file)).usages
    .filter(u => u.source_ref?.startsWith(cv.document.id + ':pick:'))
  const protectedUses = await usages()
  assert.equal(protectedUses.length, 1)
  await page.goto(list)
  // 只撤下手工视频输入。选片和交付依据仍在，接下来由方案独立撤销换图。
  place(cv.document).selection = choice
  await save(picked.revision, cv.document)
  assert.deepEqual((await read(canvasUrl)).document, cv.document)
  return async (restored, before) => {
    const expected = structuredClone(before.document)
    place(expected).selection = choice
    assert.deepEqual(restored.document.cards, expected.cards)
    assert.deepEqual(await usages(), protectedUses)
    await verifySelectedOriginal({ page, read, studio }, cv.document.id, selected.file)
    assert.deepEqual(await download(selected.file), readFileSync(movie))
    assert.deepEqual(await read(endpoint('/run-receipt'), imageRun.command), imageRun.receipt)
    assert.deepEqual(await runtime(), runs)
    assert.deepEqual(await read(tasks), taskList)
    const current = await read(controls)
    for (const key of ['media_calls', 'analysis_calls', 'direction_calls', 'check_calls', 'calls', 'video_posts', 'video_queries', 'video_downloads'])
      assert.deepEqual(current[key], after[key])
    return { runs, media: after.media_calls }
  }
}
