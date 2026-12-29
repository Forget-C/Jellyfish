import assert from 'node:assert/strict'
import { produceStuntSegments } from './produceStuntSegments.mjs'

export async function produceSubjectsTrial(context) {
  const { page, list, send, studio, query, read, canvas, videoOwners, stuntFile, image, sameContent, distinct } = context
  const url = studio + '/generation-canvases/' + canvas.id
  const document = structuredClone(canvas.document)
  const [front, rear] = videoOwners.map(o => document.cards.find(c => c.id === o.model_card_id))
  const texts = ['两人递表，敲门三声后停住', '递表者转身翻窗，另一人留在原地']
  for (const [i, card] of [front, rear].entries()) {
    card.prompt.segments.push({ id: crypto.randomUUID(), kind: 'text', text: texts[i] })
  }
  await page.setViewportSize({ width: 1440, height: 1280 })
  await page.goto(list)
  const save = revision => send(url + query, { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  if (context.videoOmissions) {
    const { videoOmissions } = await import('./videoOmissions.mjs')
    return videoOmissions(context, front, rear, save, texts)
  }
  if (context.renameReferences) {
    const { renameReferences } = await import('./renameReferences.mjs')
    return renameReferences(context, document, front, rear, save)
  }
  rear.input_bindings.reverse()
  document.input_order[rear.id].reference_image.reverse()
  const swapped = await save(canvas.revision)
  assert.deepEqual((await read(url + query)).document.cards.find(c => c.id === front.id).input_bindings, front.input_bindings)
  const compile = id => read(url + '/cards/' + id + '/compile' + query)
  assert.deepEqual((await compile(rear.id)).media.map(m => m.file_id), [image, stuntFile.id])
  rear.input_bindings.reverse()
  document.input_order[rear.id].reference_image.reverse()
  await save(swapped.revision)
  const ready = await read(url + query)
  // 另一绑定编号重复采用同源同主体，先核对保存记录，实收仍应只有两组各一张。
  const duplicate = structuredClone(front.input_bindings[0])
  duplicate.id = crypto.randomUUID()
  front.input_bindings.push(duplicate)
  await save(ready.revision)
  const current = await read(url + query)
  assert.deepEqual(current.document.cards.find(c => c.id === front.id).input_bindings, front.input_bindings)
  assert.deepEqual((await compile(front.id)).video_media.subjects.map(g => [g.name, g.media.map(m => m.file_id)]),
    [['player0', [image]], ['player1', [image]]])
  for (const id of [image, stuntFile.id]) {
    const res = await page.request.get(studio + '/files/' + id + '/download')
    assert.ok(res.ok())
    assert.equal((await res.body()).equals(sameContent), id === image || !distinct)
  }
  console.log('主体', image, stuntFile.id, distinct, current.revision)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + canvas.id)
  await produceStuntSegments({ ...context, texts, expectedDocument: ready.document })
}
