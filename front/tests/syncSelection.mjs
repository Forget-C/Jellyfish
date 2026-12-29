import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

export async function syncSelection({ page, studio, b, read, save, made, rear, next, latest, wait, download, original, button, runtime }) {
  const draft = await read(b())
  const { cards } = draft.document
  const shot = cards.find(c => c.type === 'direction.shot' && c.productions.some(p => p.model_card_id === rear))
  const place = (doc, id) => doc.cards.find(c => c.id === shot.id).production_positions.find(p =>
    p.position_id === shot.productions.find(prod => prod.model_card_id === id).position_id)
  place(draft.document, made.card_id).selection = made
  const source = { card_id: 'shared', file_id: made.file_id }
  const other = place(draft.document, rear)
  other.external_sources = [source]
  other.selection = { ...source, modality: 'video' }
  const receiver = cards.find(c => c.id === rear)
  const binding = receiver.input_bindings.find(i => i.input_port === 'first_frame')
  const fixed = cards.find(c => c.id === binding.source.card_id)
  cards.push({ id: source.card_id, type: 'content.video', file_id: made.file_id },
    { ...receiver, id: 'another', input_bindings: [{ ...binding, id: 'another-input' }] })
  draft.document.edges.push({ id: 'shared-edge', source_card: fixed.id, source_port: 'image', target_card: 'another', target_port: 'first_frame' })
  draft.document.input_order.another = { first_frame: ['shared-edge'] }
  await save(b, draft)
  await page.reload()
  const newer = next.nodes[0].outputs[0].file_id
  const picks = async id => (await read(studio + '/files/' + id)).usages
    .filter(u => u.usage_kind === 'canvas_content' && u.source_ref.startsWith(draft.document.id + ':pick:'))
    .map(u => u.source_ref).sort()
  const shared = await picks(made.file_id)
  assert.equal(shared.length, 2)
  const verify = async (file, frame = fixed.file_id) => {
    const doc = (await read(b())).document
    assert.equal(place(doc, made.card_id).selection?.file_id, file)
    assert.equal(place(doc, rear).selection.file_id, made.file_id)
    const retained = await picks(made.file_id)
    assert.equal(retained.length, file === made.file_id ? 2 : 1)
    const changed = await picks(newer)
    assert.equal(changed.length, file === newer ? 1 : 0)
    if (file) assert.deepEqual([...retained, ...changed].sort(), shared)
    assert.deepEqual(await download(made.file_id), original)
    for (const [card_id, expected] of [[rear, frame], ['another', fixed.file_id], ['follow', latest.file_id]]) {
      const preview = await read(b('/precheck'), { card_id })
      assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
      assert.equal(preview.input.video_media.frames.first.file_id, expected)
    }
    const state = await runtime()
    assert.equal(state.runs.length, 6)
    assert.equal(state.current_outputs[made.card_id][0].file_id, newer)
    console.log('选片与首帧', file, frame, fixed.file_id, latest.file_id)
  }
  await verify(made.file_id)
  const toggle = async open => {
    for (const label of open ? ['画布成果', '镜头选片'] : ['镜头选片', '画布成果']) await button(label).click()
  }
  const persist = async action => {
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/generation-canvases/' + draft.document.id + '?'))
    await action.click()
    const saved = await response
    assert.ok(saved.ok(), await saved.text())
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  }
  await toggle(true)
  const row = button('试看 · ' + newer.slice(0, 8)).locator('..')
  await persist(row.getByRole('button', { name: /^替换为/ }))
  await verify(newer)
  await persist(row.getByRole('button', { name: '取消选片' }))
  await verify(undefined)
  await toggle(false)
  await persist(button('撤销操作'))
  await verify(newer)
  await persist(button('撤销操作'))
  await verify(made.file_id)
  await toggle(true)
  const review = async () => {
    await row.getByRole('button', { name: '同时更新参考' }).click()
    await page.getByText(new RegExp(made.file_id + '.*' + newer)).waitFor()
    await button('更新首帧 · another').waitFor()
    await button('更新首帧 · ' + (draft.document.display_titles['card:' + rear] || rear)).click()
    await page.getByText(/7\.000.*其他参考保持不变/).waitFor()
  }
  await review()
  await row.getByRole('button', { name: '取消', exact: true }).click()
  await verify(made.file_id)
  await review()
  await persist(button('确认换片并更新参考'))
  const fresh = await wait(async () => (await read(b())).document.cards.find(c => c.frame_origin?.source_file_id === newer))
  assert.equal(fresh.frame_origin.at_ms, 7000)
  assert.equal(fresh.frame_origin.result.run_id, next.id)
  const expected = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ss', '7', '-frames:v', '1',
    '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'], { input: await download(newer) })
  assert.deepEqual(await download(fresh.file_id), expected)
  await verify(newer, fresh.file_id)
  await toggle(false)
  await persist(button('撤销操作'))
  await verify(made.file_id)
  await persist(button('重做操作'))
  await page.reload()
  await toggle(true)
  await verify(newer, fresh.file_id)
}
