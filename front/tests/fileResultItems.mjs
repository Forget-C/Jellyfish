import assert from 'node:assert/strict'
import { closeCanvasDetails, openCanvasCard, openRunHistoryRecord, openSummaryMenu, toggleRunHistory } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyResultItems({ page, read, send, endpoint, controls, receipt, node, studio, after }) {
  const [used, saved] = node.outputs.map(item => item.file_id)
  const source = receipt.card_id
  const file = id => studio + '/files/' + id
  const output = [source, 'current_output']
  const verify = async (id, ...expected) => {
    const detail = await read(file(id))
    assert.deepEqual(detail.canvas_locations.map(row => [row.card_id, row.kind]).sort(), expected.sort())
    assert.equal(detail.usage_count, expected.length)
    assert.equal(detail.usage_status, expected.length ? 'in_use' : 'history')
  }
  await verify(used, output)
  await verify(saved, output)
  await closeCanvasDetails(page)
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  const record = await openRunHistoryRecord(history, { cardId: source, runId: receipt.run_id })
  await record.getByRole('button', { name: '预览输出 2', exact: true }).click()
  await record.getByRole('button', { name: '另存为图片内容卡', exact: true }).click()
  await record.getByRole('status').filter({ hasText: '已另存为独立内容卡' }).waitFor()
  const { document, revision } = await read(endpoint(''))
  const locate = async (id, kind, cardId) => {
    const files = await page.context().browser().newPage({ locale: 'zh-CN' })
    await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    await files.goto(new URL('/files?file=' + id, page.url()).href)
    const dialog = files.getByRole('dialog')
    await dialog.getByText('#' + id, { exact: true }).waitFor()
    const link = dialog.getByRole('link', { name: kind })
    const opened = files.waitForEvent('popup')
    await link.press('Enter')
    const target = await opened
    await target.waitForURL('**/canvases/' + document.id + '?card=' + cardId)
    await target.locator('[data-card-id="' + cardId + '"]').waitFor()
    await target.close()
    await files.close()
  }
  await locate(saved, /当前输出/, source)
  const copy = document.cards.find(card => card.file_id === saved)
  assert.equal(copy.type, 'content.image')
  const held = [copy.id, 'card_content']
  await verify(saved, output, held)

  // 第一项另作参考，消费卡只有一条来自独立内容卡的输入。重复提交不得增加使用数。
  const model = document.cards.find(card => card.id === source)
  const consumer = structuredClone(model)
  consumer.id = 'consumer'
  consumer.input_bindings[0].source.card_id = 'material'
  document.cards.push({ id: 'material', type: 'content.image', file_id: used }, consumer)
  document.edges.push({ id: 'reference', source_card: 'material', source_port: 'image', target_card: consumer.id, target_port: 'image' })
  document.input_order[consumer.id] = { image: ['reference'] }
  const body = { request_id: crypto.randomUUID(), expected_revision: revision, document }
  for (let attempt = 0; attempt < 2; attempt++) await send(endpoint(''), body, 'PUT')
  const material = ['material', 'card_content']
  const adopted = [consumer.id, 'adopted_input']
  await verify(used, output, material, adopted)
  const checkInput = async () => {
    const check = await send(endpoint('/precheck'), { card_id: consumer.id })
    assert.equal(check.can_run, true, JSON.stringify(check.diagnostics))
    assert.deepEqual(check.input.media.map(media => media.file_id), [used])
  }
  await checkInput()
  if (process.argv.includes('--file-candidates')) {
    const { verifyCandidates } = await import('./fileCandidates.mjs')
    await verifyCandidates({ page, read, send, endpoint, receipt, used, saved, verify, output, material, adopted, file, locate })
  }
  const preview = await send(endpoint('/precheck'), { card_id: source })
  assert.ok(preview.can_run)
  assert.deepEqual((await read(controls)).media_calls, after.media_calls)
  const redo = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
  const runtime = () => read(endpoint('/runtime'))
  let run
  for (let i = 0; i < 100; i++) {
    run = (await runtime()).runs.find(item => item.id === redo.run_id)
    if (run?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.equal(run.nodes[0].status, 'succeeded')
  const fresh = run.nodes[0].outputs.map(item => item.file_id)
  assert.equal(new Set([used, saved, ...fresh]).size, 4)
  for (const id of fresh) await verify(id, output)
  await verify(used, material, adopted)
  await verify(saved, held)
  await page.reload()
  const card = page.locator('[data-card-id="' + source + '"]')
  await openSummaryMenu(card)
  await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
  const save = page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === new URL(endpoint('')).pathname)
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  assert.ok((await save).ok())
  await card.waitFor({ state: 'detached' })
  await page.reload()
  await openCanvasCard(page, consumer.id)
  await checkInput()
  for (const id of fresh) await verify(id)
  await verify(used, material, adopted)
  await verify(saved, held)
  for (const id of [used, saved]) {
    assert.equal((await page.request.delete(file(id) + '?project_id=' + document.project_id)).status(), 409)
    assert.ok((await page.request.get(file(id) + '/download')).ok())
  }
  await locate(used, /已采用输入/, consumer.id)
  await locate(saved, /卡片持有/, copy.id)
  // 逐处移除第一张的输入和内容卡，同次生成的第二张仍由另存卡保护。
  const latest = await read(endpoint(''))
  const remaining = latest.document
  remaining.cards = remaining.cards.filter(card => card.id !== consumer.id)
  remaining.edges = remaining.edges.filter(edge => edge.id !== 'reference')
  delete remaining.input_order[consumer.id]
  await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: latest.revision, document: remaining }, 'PUT')
  await verify(used, material)
  const last = await read(endpoint(''))
  last.document.cards = last.document.cards.filter(card => card.id !== 'material')
  await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: last.revision, document: last.document }, 'PUT')
  await verify(used)
  await verify(saved, held)
  if (process.argv.includes('--file-report')) {
    const { verifyFileReport } = await import('./fileReport.mjs')
    return verifyFileReport({ page, endpoint, read, send, file, controls, copy, saved, verify, held })
  }
  const files = await page.context().browser().newPage({ locale: 'zh-CN' })
  await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await page.reload()
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  const priorFile = await read(file(used))
  await page.getByRole('button', { name: '预览 ' + priorFile.name, exact: true }).click()
  const canvasPreview = page.getByRole('region', { name: '媒体预览' })
  await canvasPreview.getByText('#' + used, { exact: true }).waitFor()
  await canvasPreview.getByText('仅历史使用', { exact: true }).waitFor()
  const href = await canvasPreview.getByRole('link', { name: '在文件管理中查看当前画布' }).getAttribute('href')
  const scoped = new URL(href, page.url())
  assert.equal(scoped.searchParams.get('canvas'), document.id)
  scoped.searchParams.delete('file')
  for (const path of ['/files', '/projects/' + document.project_id + '?tab=files', scoped.href]) {
    await files.goto(new URL(path, page.url()).href)
    await files.getByRole('combobox', { name: '按使用状态筛选' }).click()
    const filtered = files.waitForResponse(r => new URL(r.url()).searchParams.get('usage_status') === 'unused')
    await files.locator('.ant-select-item-option-content:visible').filter({ hasText: /^未使用$/ }).click()
    const { data } = await (await filtered).json()
    assert.equal(data.items.find(item => item.id === used)?.usage_status, 'history')
    assert.ok(!data.items.some(item => item.id === saved))
    await files.getByText('仅历史使用', { exact: true }).first().waitFor()
  }
  await files.goto(new URL('/files?file=' + used, page.url()).href)
  await files.getByRole('button', { name: /查看生成任务|查看输出任务/ }).click()
  const dialog = files.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText('已完成', { exact: true }).waitFor()
  await dialog.getByText('用户提交', { exact: true }).waitFor()
  await dialog.getByText('用量未知 · 费用未知', { exact: true }).waitFor()
  await dialog.getByText(/结束时间（UTC） \d{4}-/).waitFor()
  await dialog.getByText('结果序号 1', { exact: true }).waitFor({ timeout: 3000 })
  await files.close()
  const prior = (await runtime()).runs.find(item => item.id === receipt.run_id)
  const original = prior.nodes.find(item => item.task_id === node.task_id)
  assert.equal(original.status, 'succeeded')
  assert.ok(original.basis.input.text)
  assert.equal(original.basis.model.id, 'story-image-model')
  assert.equal(original.basis.model.params.count, 2)
  assert.deepEqual(original.basis, node.basis)
  assert.deepEqual(original.outputs.map(item => item.file_id), [used, saved])
  assert.ok((await page.request.get(file(used) + '/download')).ok())
  // 同一次运行的两件旧图都有人工备注，第二件仍由内容卡持有。
  const draft = await read(endpoint(''))
  const notes = { [used]: '保留晨光和门框', [saved]: '保留侧光' }
  draft.document.material_notes = notes
  await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: draft.revision, document: draft.document }, 'PUT')
  await verify(used)
  await verify(saved, held)
  assert.deepEqual((await read(file(fresh[0]))).material_notes, {})
  for (const id of [used, saved]) {
    const detail = await read(file(id))
    assert.deepEqual(detail.material_notes, { [document.id]: notes[id] })
    assert.equal(detail.can_request_deletion, false)
    assert.equal(detail.deletion_project_id, null)
    const review = await page.context().browser().newPage({ locale: 'zh-CN' })
    await review.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    await review.goto(new URL('/files?file=' + id, page.url()).href)
    const modal = review.getByRole('dialog')
    await modal.getByText(notes[id], { exact: true }).waitFor({ timeout: 5000 })
    await modal.getByText('删除后保留备注文字，无法再复看原件。').waitFor()
    assert.equal(await modal.getByText('需要额外确认，默认不纳入删除。').count(), id === used ? 1 : 0)
    assert.equal(await modal.getByRole('button', { name: '删除文件' }).count(), 0)
    await review.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    await review.close()
    for (const suffix of ['', '?project_id=' + document.project_id]) {
      assert.equal((await page.request.delete(file(id) + suffix)).status(), 409)
    }
    assert.ok((await page.request.get(file(id) + '/download')).ok())
  }
  assert.deepEqual((await read(endpoint(''))).document.material_notes, notes)
  const observed = await read(controls)
  assert.equal(observed.media_calls.length, after.media_calls.length + 1)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'video_posts']) {
    assert.deepEqual(observed[key], after[key])
  }
  console.log('逐结果核对', document.id, source, receipt.run_id, used, saved, copy.id, fresh)
}
