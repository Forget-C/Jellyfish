import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyPublication({ ownership, page, device, first, b, read, send, save, controls, reader, studio, movie, api }) {
  await page.waitForURL('**/canvases/' + first.canvas_id)
  const url = page.url()
  const initial = await read(controls)
  const shot = doc => doc.cards.find(c => c.id === first.added[0].card_id)
  const { document } = ownership ? await read(b()) : await save(b, doc => {
    const still = doc.cards.find(c => c.type === 'model.image')
    still.model_id = 'story-image-model'
    still.config = { count: 1, target_ratio: '1:1', resolution_profile: 'standard' }
  })
  const runtime = () => read(b('/runtime'))
  const wait = async predicate => {
    for (let i = 0; i < 160; i++) {
      if (await predicate()) return
      await page.waitForTimeout(150)
    }
    assert.fail(String(predicate))
  }
  let count = 0
  for (const image of ownership ? [false] : [true, false]) {
    const card_id = shot(document).productions.find(p => p.position_id === (image ? 'opening' : 'segment0')).model_card_id
    const text = image ? '晴空' : '天亮'
    const edit = value => save(b, doc => { doc.cards.find(c => c.id === card_id).prompt.segments[0].text = value })
    const next = document.cards.find(c => c.id === first.added[image ? 1 : 2].card_id).productions[0].model_card_id
    let current, fixed
    // 与画布连线一致，列出各候选用途，仅绑定实际采用的一项。
    const bind = (doc, target) => {
      const ports = image && target === card_id ? ['image']
        : ['first_frame', 'last_frame', 'key_frame', 'reference_image', 'subject_image']
      doc.input_order[target] = {}
      for (const target_port of ports) {
        const id = target + '-' + target_port
        doc.edges.push({ id, source_card: fixed.id, source_port: 'image', target_card: target, target_port })
        doc.input_order[target][target_port] = [id]
      }
      doc.cards.find(c => c.id === target).input_bindings = [{ id: 'fixed-' + target, input_port: ports[0],
        source: { canvas_id: first.canvas_id, card_id: fixed.id, port_id: 'image', position: 0 } }]
    }
    const mover = await device()
    await mover.goto(url)
    const put = (revision, doc) => mover.request.put(b(), {
      data: { request_id: crypto.randomUUID(), expected_revision: revision, document: doc },
    })
    for (const phase of ownership ? ['恢复', '转移', '解除', '撤镜'] : ['布局', '恢复', '换料']) {
      await send(controls, { media_hold: true, media_cancel_reply: 'accepted' })
      const { preview_token, diagnostics } = await send(b('/precheck'), { card_id })
      assert.ok(preview_token, JSON.stringify(diagnostics))
      const command = { request_id: crypto.randomUUID(), preview_token }
      const receipt = await send(b('/runs'), command)
      const { run_id, task_ids: [task] } = receipt
      const node = async () => (await runtime()).runs.find(r => r.id === run_id).nodes[0]
      count++
      await wait(async () => (await read(controls)).media_calls.length === count)
      const { basis } = await node()
      assert.equal(basis.input.text, text)
      assert.equal(receipt.production.shot_card_id, first.added[0].card_id)
      assert.equal(receipt.task_ids.length, 1)
      if (phase === '布局') {
        const card = mover.locator(`[data-card-id="${card_id}"]`)
        const move = card.getByRole('button', { name: /^移动布局：/ })
        await move.waitFor()
        const before = await card.boundingBox()
        await move.press('Shift+ArrowRight')
        await wait(async () => (await card.boundingBox()).x > before.x)
        await mover.close()
        await save(b, doc => { doc.display_titles = { ...doc.display_titles, ['card:' + card_id]: text + '改名' } })
      } else if (phase === '恢复') {
        await edit('夜雨')
        await edit(text)
      } else if (ownership) {
        const { revision, document: doc } = await read(b())
        const original = shot(doc)
        const target = doc.cards.find(c => c.id === first.added[1].card_id)
        target.name = original.name
        assert.ok(original.name)
        original.productions = original.productions.filter(p => p.model_card_id !== card_id)
        if (phase === '转移') target.productions.push({ ...target.productions[0], model_card_id: card_id })
        if (phase === '撤镜') doc.cards = doc.cards.filter(c => c.id !== original.id)
        const response = await put(revision, doc)
        assert.ok(response.ok(), (await response.text()).slice(0, 500))
        assert.equal((await mover.request.delete(studio + '/files/' + fixed.file_id)).status(), 409)
      } else {
        await save(b, doc => bind(doc, card_id))
      }
      const saved = await read(b())
      if (phase === '解除') {
        const doc = structuredClone(saved.document)
        doc.cards = doc.cards.filter(c => c.id !== card_id)
        const busy = await put(saved.revision, doc)
        assert.equal(busy.status(), 409)
        assert.match(await busy.text(), /RUN_SCOPE_BUSY/)
      }
      await send(controls, { media_hold: false })
      await wait(async () => (await runtime()).runs.find(r => r.id === run_id).lifecycle === 'finished')
      const done = await node()
      console.log(phase, command.request_id, run_id, task, done.status, done.error_message, done.result_set_id, done.outputs[0]?.file_id)
      assert.equal(done.status, 'succeeded')
      assert.equal(done.task_id, task)
      assert.deepEqual(done.basis, basis)
      assert.deepEqual(await read(b('/run-receipt'), command), receipt)
      assert.deepEqual((await read(b())).document, saved.document)
      const result = await read(api + '/api/v1/film/tasks/' + task + '/result')
      const file = done.outputs[0].file_id
      assert.deepEqual(result.outputs.map(o => o.file_id), [file])
      const download = await reader.request.get(studio + '/files/' + file + '/download')
      assert.ok(download.ok())
      const call = (await read(controls)).media_calls[count - 1]
      assert.deepEqual(call.body, image
        ? { prompt: text, model: 'gpt-image-1', size: '1024x1024', n: 1, response_format: 'url' }
        : { prompt: text, model: 'viduq2', aspect_ratio: '16:9', duration: 8, resolution: '720p' })
      if (image) assert.equal(createHash('sha256').update(await download.body()).digest('hex'), call.digest)
      else assert.deepEqual(await download.body(), await readFile(movie))
      if (ownership && phase !== '恢复') {
        assert.equal(done.current_output_updated, false)
        const state = await runtime()
        assert.deepEqual(state.runs.find(r => r.id === run_id).production, receipt.production)
        assert.equal(state.current_outputs[card_id][0].file_id, current)
        assert.equal((await read(b('/precheck'), { card_id: next })).input.video_media.frames.first.file_id, fixed.file_id)
        assert.equal(receipt.production.shot_id, first.added[0].shot_id)
        assert.equal(receipt.production.position_id, 'segment0')
        assert.equal(receipt.production.alternative_id ?? null, null)
        if (phase === '撤镜') assert.equal(shot(saved.document), undefined)
        if (phase === '转移') {
          const pick = { run_id, card_id, file_id: file, position: 0, modality: 'video' }
          const precheck = await read(b('/precheck'), { card_id })
          assert.equal(precheck.revision, saved.revision)
          assert.equal(precheck.can_run, true)
          const doc = structuredClone(saved.document)
          const target = doc.cards.find(c => c.id === first.added[1].card_id)
          assert.equal(target.name, shot(doc).name)
          assert.ok(target.productions.some(p => p.model_card_id === card_id && p.position_id === 'segment1'))
          target.production_positions.find(p => p.position_id === 'segment1').selection = pick
          const rejected = await put(saved.revision, doc)
          assert.equal(rejected.ok(), false)
          assert.match(await rejected.text(), /INVALID_SHOT_SELECTION/)
          assert.deepEqual((await read(b())).document, saved.document)
          const reused = await save(b, doc => {
            shot(doc).production_positions.find(p => p.position_id === 'segment0').selection = pick
          })
          assert.deepEqual(shot(reused.document).production_positions.find(p => p.position_id === 'segment0').selection, pick)
        }
        if (phase === '撤镜') await mover.close()
        else await save(b, doc => {
          for (const c of doc.cards.filter(c => c.type === 'direction.shot'))
            c.productions = document.cards.find(old => old.id === c.id).productions
        })
        continue
      }
      if (phase !== '换料') current = file
      assert.equal((await runtime()).current_outputs[card_id][0].file_id, current)
      assert.equal(done.current_output_updated, phase !== '换料')
      if (phase === '恢复') {
        fixed = image ? await read(b('/runs/' + run_id + '/nodes/' + done.id + '/outputs/0/content'))
          : await send(b('/video-frames'), { source_card_id: card_id, source_file_id: file, at_ms: 1000,
            result: { run_id, node_id: done.id, position: 0 }, request_id: crypto.randomUUID() })
        await save(b, doc => {
          doc.cards.push(fixed)
          bind(doc, next)
        })
      }
      if (phase !== '换料') continue
      const revised = await read(b('/precheck'), { card_id })
      if (image) assert.deepEqual(revised.input.media.map(m => m.file_id), [fixed.file_id])
      else assert.equal(revised.input.video_media.frames.first.file_id, fixed.file_id)
      await reader.goto(url)
      await toggleRunHistory(reader)
      const detail = await openRunHistoryRecord(reader.getByRole('region', { name: '画布运行历史' }), { cardId: card_id, runId: run_id })
      await detail.getByText('本次输入', { exact: true }).click()
      await detail.getByLabel('历史实际输入').getByText(text, { exact: true }).waitFor()
      await detail.getByText('输入或发布条件有变，本次结果仅入历史', { exact: true }).waitFor()
      if (image) await detail.locator('img').first().waitFor()
      else await detail.getByRole('button', { name: '播放视频' }).click()
      await toggleRunHistory(reader)
      assert.equal((await runtime()).current_outputs[card_id][0].file_id, current)
      assert.deepEqual((await read(b())).document, saved.document)
      const selection = { run_id, card_id, file_id: file, position: 0, modality: image ? 'image' : 'video' }
      const selected = await save(b, doc => {
        shot(doc).production_positions.find(p => p.position_id === receipt.production.position_id).selection = selection
      })
      assert.deepEqual(shot(selected.document).production_positions.find(p => p.position_id === receipt.production.position_id).selection, selection)
      const downstream = await read(b('/precheck'), { card_id: next })
      assert.equal(downstream.input.video_media.frames.first.file_id, fixed.file_id)
      assert.deepEqual(selected.document.cards.find(c => c.id === next), saved.document.cards.find(c => c.id === next))
      assert.equal((await runtime()).current_outputs[card_id][0].file_id, current)
    }
  }
  const state = await read(controls)
  assert.equal((await runtime()).runs.length, ownership ? 4 : 6)
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(state[key].length, ownership ? 4 : 3)
  console.log('受控端生成、视频提交、查询、下载', state.media_calls.length, state.video_posts.length, state.video_queries.length, state.video_downloads.length)
  assert.equal(state.media_calls.length, ownership ? 4 : 6)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
    assert.deepEqual(state[key], initial[key])
}
