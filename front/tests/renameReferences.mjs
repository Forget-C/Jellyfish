import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { produceStuntSegments } from './produceStuntSegments.mjs'

export async function renameReferences(context, document, front, rear, save) {
  const { canvas, page, studio, query, read, controls, image, stuntFile } = context
  const url = studio + '/generation-canvases/' + canvas.id
  const check = () => read(url + '/precheck' + query, { card_id: rear.id })
  const display = async () => {
    await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '打开画布', exact: true }).click()
    await page.waitForURL('**/canvases/' + canvas.id)
    const editor = await openCanvasCard(page, rear.id)
    const tokens = editor.locator('.generation-prompt-token')
    await tokens.first().waitFor()
    console.log('显示', await tokens.allTextContents())
    return tokens.allTextContents()
  }
  const mention = b => ({ kind: 'reference', id: crypto.randomUUID(), binding_id: b.id, source: b.source })
  const text = text => ({ kind: 'text', id: crypto.randomUUID(), text })
  const [stunt, original] = rear.input_bindings
  rear.prompt.segments = [mention(stunt), text('翻窗，'), mention(original), text('留在原地')]
  let saved = await save(canvas.revision)
  const initial = await check()
  console.log('初始', initial.input.text, initial.diagnostics, rear.input_bindings)
  assert.equal(initial.input.text, '[@1]翻窗，[@2]留在原地')
  assert.deepEqual(initial.input.media.map(m => m.file_id), [stuntFile.id, image])
  const before = await display()
  await page.goto(context.list)
  document.display_titles ??= {}
  for (const b of rear.input_bindings) document.display_titles[b.source.card_id] = '同名演员'
  rear.input_bindings.reverse()
  document.input_order[rear.id].reference_image.reverse()
  rear.prompt.segments.push(text(before[0]))
  saved = await save(saved.revision)
  const stale = await check()
  console.log('过期', stale.input.text, stale.diagnostics)
  assert.equal(stale.can_run, false)
  assert.ok(stale.diagnostics.some(d => d.code === 'UNCONFIRMED_REFERENCE'))
  rear.prompt.segments.pop()
  const cross = structuredClone(document)
  cross.cards.find(c => c.id === rear.id).prompt.segments.push(mention(front.input_bindings[0]))
  const invalid = await page.request.put(url + query, { data: { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: cross } })
  console.log('跨段', invalid.status(), (await invalid.text()).slice(0, 400))
  assert.equal(invalid.status(), 422)
  assert.equal((await read(url + query)).revision, saved.revision)
  await save(saved.revision)
  const ready = await read(url + query)
  assert.deepEqual(ready.document.display_titles, document.display_titles)
  assert.equal((await read(controls)).media_calls.length, 0)
  assert.deepEqual((await read(url + '/runtime' + query)).runs, [])
  const originalFile = await page.request.get(studio + '/files/' + image + '/download')
  assert.ok(originalFile.ok() && (await originalFile.body()).equals(context.sameContent))
  console.log('修正', ready.revision, image, stuntFile.id)
  const after = await display()
  assert.deepEqual(after, [...before].reverse())
  await produceStuntSegments({ ...context, texts: ['两人递表，敲门三声后停住', '[@2]翻窗，[@1]留在原地'], expectedDocument: ready.document })
}
