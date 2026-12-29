import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifySegmentCheck({ page, b, read, save, runtime, controls, calls, front, rear, report, reports }) {
  const action = '核对两段画面先后与服装一致性'
  const current = await runtime()
  const files = [front, rear].map(id => current.current_outputs[id][0].file_id)
  const button = name => page.getByRole('button', { name, exact: true })
  const prepare = async () => {
    await button('准备验收').click()
    await page.getByRole('button', { name: /查看验收卡 ·/ }).click()
    await page.getByRole('tab', { name: '验收要求' }).click()
    await page.getByRole('textbox', { name: '要求内容 1' }).waitFor()
    await page.reload()
  }
  const plan = page.locator('.generation-check-editor:visible')
  const submit = plan.getByRole('button', { name: '确认逐份验收' })
  const check = name => plan.getByRole('checkbox', { name })
  const receipts = () => read(controls).then(state => state.check_calls)
  // 按要求内的引用顺序验收。只交换引用，不改变连线、当前输出或选片。
  const prepareOrder = async reverse => {
    const draft = await read(b())
    const { cards, edges, input_order } = draft.document
    const card = cards.find(c => c.id === 'check')
    if (!reverse) {
      edges.push({ id: 'check-rear', source_card: rear, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
      input_order.check.check_basis.push('check-rear')
    }
    const order = reverse ? [rear, front] : [front, rear]
    const refs = order.map(card_id => ({ kind: 'reference', id: card_id, source: { canvas_id: draft.id, card_id, port_id: 'video', position: 0 } }))
    card.acceptance_requirements = [card.acceptance_requirements[0], { id: 'order', content: action, stage: 'post',
      document: { segments: [...refs, { kind: 'text', id: 'words', text: action }] } }]
    await save(b, draft)
    await page.reload()
    if (!reverse) {
      const shot = cards.find(c => c.productions?.some(p => p.model_card_id === front))
      await openCanvasCard(page, shot.id)
      await prepare()
      await openCanvasCard(page, rear)
      await prepare()
      await button('画布成果').click()
      await page.locator('.generation-files-row').filter({ hasText: /视频/ }).first().click()
      await page.getByRole('button', { name: /到生成卡准备验收/ }).click()
      await prepare()
    }
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '产物验收' }).click()
    const preview = page.waitForResponse(r => r.url().includes('/check/batch?') && r.ok())
    await page.getByRole('switch', { name: '多选材料' }).click()
    const entries = (await (await preview).json()).data
    console.log('预检', entries.map(e => [e.check_model_id, e.observation_method, e.estimated_calls, e.reason, e.product?.file_id, e.materials?.map(m => m.file_id)]))
    assert.deepEqual(entries.map(entry => entry.observation_method), ['video_sequence', 'video_sequence', 'materials'])
    for (const entry of entries) {
      assert.ok(!entry.reason)
      assert.equal(entry.check_model_id, 'view')
      assert.equal(entry.estimated_calls, 1)
      assert.equal(entry.items.filter(i => i.enabled).length, 1)
    }
    assert.deepEqual(entries.filter(e => e.product).map(e => e.product.file_id), files)
    assert.deepEqual(entries.find(e => e.materials?.length).materials.map(m => m.file_id), reverse ? files.toReversed() : files)
    await check(new RegExp(action)).check()
  }
  await prepareOrder(false)
  await check(/^1\./).check()
  await plan.getByText(/缺少材料/).waitFor()
  assert.ok(await submit.isDisabled())
  await button('本次取消该要求').click()
  await plan.getByText('已选 1 份 · 预计调用 1 次').waitFor()
  assert.deepEqual(await receipts(), calls.check_calls)
  assert.deepEqual(await reports(), [report])
  const beforeTasks = (await read(new URL('/api/v1/film/tasks', b()).href)).items
  const run = async (count, total) => {
    const accepted = page.waitForResponse(r => r.url().includes('/batch/runs') && r.request().method() === 'POST')
    await submit.click()
    const response = await accepted
    assert.equal(response.request().postDataJSON().expected_calls, count)
    const ids = (await response.json()).data.map(r => r.id)
    assert.equal(ids.length, count)
    for (let i = 0; i < 120; i++) {
      const fresh = (await reports()).filter(r => ids.includes(r.id))
      if (fresh.length === count && fresh.every(r => r.results.length)) {
        assert.equal((await receipts()).length, total)
        console.log('报告', fresh.map(r => [r.id, r.product?.file_id, r.executions]))
        return fresh
      }
      await page.waitForTimeout(200)
    }
    assert.fail('未收到验收结果')
  }
  const [partial] = await run(1, 2)
  assert.equal(partial.product.file_id, files[0])
  assert.deepEqual(partial.results.map(r => r.outcome), ['risk'])
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByRole('switch', { name: '多选材料' }).click()
  await plan.getByRole('button', { name: '全选', exact: true }).click()
  await plan.getByText('已选 2 份 · 预计调用 3 次').waitFor()
  assert.equal((await receipts()).length, 2)
  const batch = await run(3, 5)
  const group = batch.find(r => r.materials?.length)
  assert.deepEqual(group.materials.map(m => m.file_id), files)
  await prepareOrder(true)
  await button('补齐所需材料').click()
  await plan.getByText('已选 2 份 · 预计调用 1 次').waitFor()
  assert.equal((await receipts()).length, 5)
  const [reversed] = await run(1, 6)
  assert.deepEqual(reversed.materials.map(m => m.file_id), files.toReversed())
  await page.reload()
  const final = await read(controls)
  const marker = rgb => rgb.map(v => v > 230 ? '1' : v < 20 ? '0' : '?').join('')
  console.log('实收', final.check_calls.map(c => c.pixels))
  assert.deepEqual(final.check_calls.filter(c => c.materials).map(c => c.pixels.map(marker)), [['101', '111'], ['111', '101']])
  assert.deepEqual(final.check_calls.filter(c => !c.materials).map(c => marker(c.pixels[0])).sort(), ['101', '101', '110', '111'])
  for (const key of ['video_posts', 'video_queries', 'video_downloads', 'media_calls']) assert.deepEqual(final[key], calls[key])
  const tasks = (await read(new URL('/api/v1/film/tasks', b()).href)).items
  const added = tasks.filter(t => !beforeTasks.some(old => old.task_id === t.task_id))
  console.log('新增验收任务', added.map(t => [t.task_id, t.status]))
  assert.deepEqual(added.map(t => t.status), Array(5).fill('succeeded'))
  assert.deepEqual((await runtime()).runs, current.runs)
  const history = await reports()
  assert.equal(history.length, 6)
  for (const r of [report, partial, ...batch, reversed]) {
    assert.deepEqual(history.find(h => h.id === r.id).results, r.results)
    assert.deepEqual(r.results.map(item => item.outcome), ['risk'])
    assert.deepEqual(r.omitted, [])
  }
}
