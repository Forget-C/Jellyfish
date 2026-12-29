import assert from 'node:assert/strict'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

/** 交付镜头阻止打断连续范围并显式转移生成卡。另用同画布两条完整引用验证可拆合的正例。 */
export async function protectResults({ page, read, send, canvasUrl, reopen, final, owner, primary, rear, studio, original }) {
  const draft = structuredClone(final.document)
  const shot = draft.cards.find(c => c.id === owner.id)
  const tail = owner.production_positions.find(p => p.position_id === rear.position_id)
  assert.deepEqual(shot.production_positions.at(-1), tail)
  shot.productions.push({ ...rear, model_card_id: primary.model_card_id })
  const files = [shot.alternatives[0].production_positions[0].selection.file_id, tail.selection.file_id]
  const parts = files.map((file_id, i) => {
    const source = { card_id: 'whole-' + i, file_id }
    draft.cards.push({ id: source.card_id, type: 'content.video', file_id })
    return { position_id: 'part-' + i, purpose: 'segment', external_sources: [source], selection: { ...source, modality: 'video' } }
  })
  draft.cards.push({ id: 'whole', type: 'direction.shot', name: '完整片段', production_positions: parts })
  await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: final.revision, document: draft }, 'PUT')
  const transferred = await read(canvasUrl)
  const invalid = structuredClone(transferred.document)
  invalid.cards.find(c => c.id === owner.id).production_positions.at(-1).selection = shot.alternatives[0].production_positions[0].selection
  const rejected = await page.request.put(canvasUrl, { data: {
    request_id: crypto.randomUUID(), expected_revision: transferred.revision, document: invalid,
  } })
  assert.ok(!rejected.ok())
  assert.match(await rejected.text(), /INVALID_SHOT_SELECTION/)
  assert.deepEqual(await read(canvasUrl), transferred)
  await reopen()
  await openCanvasCard(page, owner.id)
  const panel = page.getByRole('region', { name: '制作位置', exact: true })
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  await panel.getByRole('button', { name: '视频片段 ' + shot.production_positions.length }).click()
  await click('上移制作位置')
  await page.getByText(/替代范围重叠或片段不连续/).waitFor({ timeout: 5000 })
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'whole')
  await panel.getByRole('button', { name: '视频片段 2' }).click()
  await click('上移制作位置')
  await closeCanvasDetails(page)
  await click('保存画布')
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  await click('画布成果')
  await click('镜头选片')
  await click('合并下一镜 1')
  await page.getByText(/请人工核对。仅可拆合/).waitFor({ timeout: 5000 })
  await click('取消')
  const verify = async (action, confirm, expected) => {
    await click(action)
    const put = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/generation-canvases/' + final.id + '?'))
    await click(confirm)
    const response = await put
    assert.ok(response.ok(), await response.text())
    const cards = (await read(canvasUrl)).document.cards
    const positions = cards.filter(c => c.type === 'direction.shot' && c.id !== owner.id).map(c => c.production_positions)
    assert.deepEqual(positions.flat().map(p => p.selection.file_id), files.toReversed())
    assert.deepEqual(positions.map(p => p.length), expected)
  }
  await verify('拆出末段 2', '确认拆镜', [1, 1])
  await verify('合并下一镜 2', '确认合镜', [2])
  await reopen()
  await openCanvasCard(page, owner.id)
  const saved = (await read(canvasUrl)).document
  const current = saved.cards.find(c => c.id === owner.id)
  assert.deepEqual(current.production_positions, shot.production_positions)
  assert.deepEqual(current.alternatives, shot.alternatives)
  assert.deepEqual(current.productions, shot.productions)
  assert.deepEqual(saved.edges, draft.edges)
  for (const file of files) {
    const url = studio + '/files/' + file
    const detail = await read(url)
    const picks = detail.usages.filter(u => u.usage_kind === 'canvas_content' && u.source_ref.startsWith(saved.id + ':pick:'))
    assert.equal(picks.length, 2)
    assert.deepEqual(await (await page.request.get(url + '/download')).body(), original)
    console.log('选片与原件', file, picks.length, detail.canvas_locations.map(c => c.card_id))
  }
}
