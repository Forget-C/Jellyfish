import assert from 'node:assert/strict'

export async function verifyTargetExit({ files, project_id, b, read, send, controls, save, ids, first, wait, api, reader, commands, receipts }) {
  const runtime = () => read(b('/runtime'))
  const original = (await runtime()).current_outputs[ids[0]]
  assert.equal(original.length, 1)
  const selected = await save(b, doc => {
    doc.cards.find(c => c.id === first.added[0].card_id).production_positions[0].selection = {
      run_id: receipts[0].run_id, card_id: ids[0], file_id: original[0].file_id, modality: 'video', position: 0,
    }
  })
  // 先在原位取消重做，再让另一镜头撤下，取消确认后合法移除生成卡。
  for (const i of [0, 2]) {
    const card_id = ids[i]
    await send(controls, { media_hold: !i, hold_first_poll: true, media_cancel_reply: i ? 'confirmed' : 'accepted' })
    const { preview_token } = await send(b('/precheck'), { card_id })
    const command = { request_id: crypto.randomUUID(), preview_token }
    const receipt = await send(b('/runs'), command)
    commands.push(command)
    receipts.push(receipt)
    const [id] = receipt.task_ids
    const task = () => read(api + '/api/v1/film/tasks/' + id + '/status')
    const node = async () => (await runtime()).runs.find(r => r.id === receipt.run_id).nodes[0]
    const remote = 'storyboard-video-' + (i ? 5 : 4)
    if (!i) {
      // 仍在跟踪时收到原提交编号，只接续原请求。开门则在停止后收到编号。
      await wait(async () => (await read(controls)).media_calls.length === 4)
      await send(controls, { restart_worker: 'takeover_submit' })
      await wait(async () => (await node()).stage === 'submission_unknown')
      await send(controls, { media_hold: false })
      // 即使接手续查已到达，旧提交的完成信号也应保留至下次接管。
      await wait(async () => (await read(controls)).held_video === remote)
      await wait(async () => (await read(controls)).late_worker_done)
    } else await wait(async () => (await read(controls)).held_video === remote)
    const remove = doc => { doc.cards = doc.cards.filter(c => c.id !== card_id) }
    if (i) {
      const { document, revision } = await save(b, doc => {
        doc.cards = doc.cards.filter(c => c.id !== first.added[i].card_id)
      })
      remove(document)
      const blocked = await reader.request.put(b(), { data: { document, expected_revision: revision, request_id: crypto.randomUUID() } })
      assert.equal(blocked.status(), 409, await blocked.text())
      assert.match(await blocked.text(), /RUN_SCOPE_BUSY/)
    }
    await send(b('/runs/' + receipt.run_id + '/cancel'), undefined, 'POST')
    await send(controls, { restart_worker: 'takeover' })
    await wait(async () => (await node()).status === 'cancelled')
    const before = await task()
    console.log(command.request_id, receipt.run_id, id, before.remote_cancellation)
    assert.ok(before.cancel_requested)
    assert.equal(before.remote_cancellation, i ? 'confirmed' : 'unconfirmed')
    let expected = selected
    if (i) {
      const removed = await save(b, remove)
      assert.ok(!removed.document.cards.some(c => [card_id, first.added[i].card_id].includes(c.id)))
      expected = await save(b, doc => {
        doc.cards.push({ id: 'after-exit', type: 'content.video', file_id: original[0].file_id })
      })
    }
    const verifyExit = async () => {
      const saved = await read(b())
      assert.equal(saved.revision, expected.revision)
      assert.deepEqual(saved.document, expected.document)
      assert.deepEqual(await task(), before)
      assert.deepEqual((await node()).outputs, [])
      assert.equal((await node()).status, 'cancelled')
      assert.deepEqual((await runtime()).current_outputs[ids[0]], original)
      if (!i) return
      const detail = await read(files + original[0].file_id)
      assert.deepEqual(Object.keys(detail.projects), [project_id])
      assert.equal(detail.deletion_status, null)
      assert.deepEqual(detail.canvas_locations.map(row => [row.canvas_id, row.card_id, row.kind]).sort(), [
        [first.canvas_id, ids[0], 'current_output'],
        [first.canvas_id, first.added[0].card_id, 'selection'],
        [first.canvas_id, 'after-exit', 'card_content'],
      ].sort())
    }
    if (i) {
      assert.deepEqual(await read(b('/run-receipt'), command), receipt)
      await verifyExit()
      assert.deepEqual(await read(b('/runs'), command), receipt)
      await verifyExit()
    }
    await send(controls, { hold_first_poll: false })
    await wait(async () => (await read(controls)).late_worker_done)
    await verifyExit()
  }
}
