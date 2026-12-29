import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function reviewLooks({ page, download, picked, items, runs, read, send, endpoint, save, controls, tasks }) {
  const doc = picked.document
  const check = 'looks-check'
  doc.cards.push({ id: check, type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
    acceptance_requirements: [{ id: 'gesture', stage: 'post', content: '核对接表手势' }, { id: 'pattern', stage: 'post', content: '核对表带花纹' }] })
  const edges = items.map(({ model }) => ({ id: crypto.randomUUID(), source_card: model.id, source_port: 'check_basis', target_card: check, target_port: 'check_basis' }))
  doc.edges.push(...edges)
  doc.input_order[check] = { check_basis: edges.map(e => e.id) }
  await save(picked.revision, doc)
  const before = await read(endpoint(''))
  const path = suffix => endpoint('/checks/' + check + suffix)
  const products = await read(path('/products'))

  const versions = items.map(({ file }, index) => {
    const { run_id, node_id, position } = products.find(p => p.file_id === file)
    assert.equal(run_id, runs[index + 1].id)
    return { run_id, node_id, position }
  })
  const reports = () => read(path('/reports'))
  async function run(route, body = {}) {
    const preview = await read(path(route + (body.products ? '/preview' : '')), body.products ? body : undefined)

    assert.equal(preview.estimated_calls, 1)
    const receipt = await send(path(route + '/runs'), { request_id: crypto.randomUUID(), basis_hash: body.products ? preview.basis_hash : preview.basis.basis_hash,
      expected_calls: 1, ...(body.products ? body : { check_model_id: 'view', expected_revision: before.revision }) })
    for (let i = 0; i < 100; i++) {
      const report = (await reports()).find(r => r.id === receipt.id)
      if (report?.results.length) return report
      await page.waitForTimeout(200)
    }
    assert.fail(JSON.stringify(await reports()))
  }
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const button = name => panel.getByRole('button', { name, exact: true })
  const frame = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
    { input: await download(items[0].file) })
  await page.reload()
  await page.getByRole('button', { name: '打开画布助手' }).click()
  await button('添加素材或引用').click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: '上传素材' }).click()
  await (await chooser).setFiles({ name: '窗边首帧.png', mimeType: 'image/png', buffer: frame })
  await button('移除 窗边首帧').waitFor()
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('只审看窗边选片首帧，能否判断接表手势？')
  await button('发送消息').click()
  await panel.getByText(/首帧为青绿色/).waitFor()
  assert.equal(review.length, 3)
  assert.ok(review[0].includes(frame.toString('base64')))
  assert.deepEqual(await reports(), [])
  assert.deepEqual((await read(controls)).check_calls, [])
  await button('关闭画布助手').click()
  console.log('首帧审看', items[0].file)
  const first = versions[0]
  const report = await run('/products/' + [first.run_id, first.node_id, first.position].join('/'))
  console.log('单验', JSON.stringify(report.results))
  const seam = await run('/joint', { products: versions })
  console.log('衔接', JSON.stringify(seam.results))
  assert.deepEqual(seam.joint_products.map(p => p.run_id), versions.map(v => v.run_id))
  assert.equal(report.results[0].outcome, 'nonconforming')
  const history = await reports()
  assert.equal(history.length, 2)
  const counts = await read(controls)
  assert.equal(counts.check_calls.length, 2)
  assert.deepEqual(seam.results[0].observed_media.map(m => m.evidence_range),
    [{ start_ms: 2000, end_ms: 3000 }, { start_ms: 0, end_ms: 1000 }])
  // 先撤下，再明确选回未通过的同一版，排除旧选片只是没有被自动清理。
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  await drawer.getByRole('button', { name: '镜头选片' }).click()
  const row = drawer.getByRole('button', { name: '试看 · ' + items[0].file.slice(0, 8), exact: true }).locator('..')
  const selected = canvas => canvas.document.cards.find(c => c.id === items[0].shotId)
    .production_positions.find(p => p.position_id === items[0].owner.position_id).selection
  for (const action of ['取消选片', /^选用 /]) {
    await row.getByRole('button', { name: action }).click()
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    const choice = selected(await read(endpoint('')))
    if (action === '取消选片') assert.ok(!choice)
    else assert.deepEqual(choice, selected(before))
  }
  const taskList = await read(tasks)
  const target = items[0].model.id
  const expected = structuredClone(before.document.cards)
  const segment = expected.find(c => c.id === target).prompt.segments.at(-1)
  segment.text += '，右手接表'
  change = { card_id: target, target: { kind: 'model_prompt_segment', segment_id: segment.id, basis_ids: [] }, text: segment.text }
  await page.reload()
  await openCanvasCard(page, check)
  await page.getByRole('tab', { name: '检查记录' }).click()
  const details = page.getByRole('region', { name: '检查报告' })
  await details.getByText('接缝待核对', { exact: true }).waitFor({ timeout: 5000 })
  await page.getByRole('combobox', { name: '选择检查报告' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/生成后.*产物/).click()
  await details.getByText('未选花纹建议').waitFor()
  await details.getByRole('article').filter({ hasText: '核对接表手势' }).getByRole('button', { name: '请助手修改 · ' + target }).click()
  await button('同意').waitFor({ timeout: 12000 })
  assert.equal(repair.length, 3)
  assert.ok(repair[1].includes(report.id))
  assert.match(repair.join(''), /保留原件/)
  assert.doesNotMatch(repair.join(''), /未选花纹|接缝待核对|人工复核音轨/)
  assert.ok(!repair.join('').includes(seam.id))
  assert.deepEqual((await read(endpoint(''))).document.cards, before.document.cards)
  await button('同意').click()
  await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
  await page.reload()
  assert.deepEqual((await read(endpoint(''))).document.cards, expected)
  assert.deepEqual(await reports(), history)
  assert.deepEqual(await read(tasks), taskList)
  const current = await read(controls)
  for (const key of ['media_calls', 'check_calls', 'video_posts']) assert.deepEqual(current[key], counts[key])
  console.log('建议采用', picked.id, target, report.id, seam.id, review.length, repair.length)
}

let change
const review = []
const repair = []

export function reply(messages, turn) {
  const requests = change ? repair : review
  requests.push(JSON.stringify(messages))
  const call = (name, args) => ({ role: 'assistant', tool_calls: [
    { id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } },
  ] })
  if (!turn.some(m => m.tool_call_id === 'read_canvas'))
    return call('read_canvas', change ? { view: 'detail', card_ids: [change.card_id] } : {})
  if (!change) {
    if (!turn.some(m => m.tool_call_id === 'load_canvas_skill')) return call('load_canvas_skill', { skill_id: 'footage-review' })
    return { role: 'assistant', content: '首帧为青绿色，无法判断后续接表动作。建议核对手势。' }
  }
  if (!turn.some(m => m.tool_call_id === 'preview_canvas_changes'))
    return call('preview_canvas_changes', { groups: [{ title: '调整接表手势', changes: [{ kind: 'edit_field', change }] }] })
  return { role: 'assistant', content: '请核对接表手势。' }
}
