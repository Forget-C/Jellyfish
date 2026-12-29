import assert from 'node:assert/strict'
import { openCanvasCard, closeCanvasDetails, toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyHistoryCheck({ publish, corridor, page, versions, b, read, save, runtime, download, controls, api, precheck, check }) {
  const [, second, , fourth] = versions
  const before = (await read(b())).document
  const current = await runtime()
  const calls = await read(controls)
  const reports = () => read(b('/checks/check/reports'))
  const tasks = () => read(api + '/api/v1/film/tasks').then(data => data.items)
  const initial = await tasks()
  const button = name => page.getByRole('button', { name, exact: true })
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  const preview = item => drawer.locator('video[data-preview-file-id="' + item.file_id + '"]')
  const selection = doc => {
    const shot = doc.cards.find(c => c.productions?.some(p => p.model_card_id === second.card_id))
    const front = shot.productions.find(p => p.model_card_id === second.card_id)
    return shot.production_positions.find(p => p.position_id === front.position_id).selection
  }
  assert.equal(current.current_outputs[second.card_id][0].file_id, fourth.file_id)
  assert.equal(current.runs.length, corridor ? 7 : 4)
  assert.deepEqual(calls.check_calls, [])
  for (const key of ['video_posts', 'video_queries', 'video_downloads', 'media_calls']) assert.equal(calls[key].length, corridor ? (key === 'media_calls' ? 8 : 7) : 5)
  if (corridor) {
    for (const i of [4, 5, 7]) assert.deepEqual(calls.media_calls[i], calls.media_calls[2])
  } else for (const call of calls.media_calls.slice(2)) assert.deepEqual(call, calls.media_calls[1])
  await page.reload()
  await button('画布成果').click()
  await drawer.getByRole('button', { name: '镜头选片' }).click()
  const view = button('试看 · ' + second.file_id.slice(0, 8))
  await view.click()
  await button('对比 · ' + fourth.file_id.slice(0, 8)).click()
  await preview(fourth).waitFor()
  await preview(second).evaluate(video => video.play())
  const source = await preview(second).evaluate(video => video.currentSrc)
  const original = await download(second.file_id)
  assert.deepEqual(await (await page.request.get(source)).body(), original)
  assert.deepEqual((await read(b())).document, before)
  await view.locator('xpath=..').getByRole('button', { name: /^选用 / }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await page.reload()
  await openCanvasCard(page, second.card_id)
  await button('准备验收').click()
  await page.getByRole('button', { name: /查看验收卡 ·/ }).click()
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByText(/历史成果.*另存.*内容卡/).first().waitFor()
  // 第二版已不是当前输出。按原运行直接预检必须明确拒绝，不能返回第四版。
  const node = current.runs.find(run => run.id === second.run_id).nodes[0]
  const rejected = await page.request.get(b(`/checks/check/products/${second.run_id}/${node.id}/${second.position}`))
  assert.equal(rejected.status(), 409)
  assert.match(await rejected.text(), /请选择当前输出并重新确认/)
  await closeCanvasDetails(page)
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  const record = await openRunHistoryRecord(history, { cardId: second.card_id, runId: second.run_id })
  const chosen = (await read(b())).document
  assert.deepEqual(selection(chosen), second)
  assert.deepEqual(chosen.cards.map(c => c.id), before.cards.map(c => c.id))
  assert.deepEqual(chosen.edges, before.edges)
  await record.getByRole('button', { name: '另存为视频内容卡', exact: true }).click()
  await record.getByRole('status').filter({ hasText: '已另存为独立内容卡' }).waitFor()
  const url = page.url()
  await page.goto('about:blank')
  const saved = await read(b())
  const { cards, edges, input_order } = saved.document
  const added = cards.filter(c => !before.cards.some(row => row.id === c.id))
  assert.equal(added.length, 1)
  const [copy] = added
  console.log('另存', second, fourth, copy)
  assert.equal(copy.type, 'content.video')
  assert.equal(copy.file_id, second.file_id)
  assert.equal(copy.origin.run_id, second.run_id)
  assert.equal(copy.origin.position, second.position)
  assert.equal(copy.origin.node_id, node.id)
  assert.equal(copy.origin.canvas_id, saved.id)
  assert.deepEqual(edges, before.edges)
  assert.deepEqual(input_order, before.input_order)
  edges.push({ id: 'history', source_card: copy.id, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
  input_order.check.check_basis.push('history')
  saved.document.display_titles = { ...saved.document.display_titles, ['card:' + copy.id]: '历史第二版' }
  await save(b, saved)
  await page.goto(url)
  const chooseCopy = async () => {
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '产物验收' }).click()
    await page.getByRole('combobox', { name: /生成目标|验收目标/ }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('历史第二版', { exact: true }).click()
  }
  await chooseCopy()
  if (process.argv.includes('--replace-check')) {
    const dialog = page.getByRole('dialog', { name: '验收卡' })
    await dialog.getByText(second.file_id, { exact: true }).waitFor()
    const preview = await dialog.innerText()
    assert.match(preview, /确认画面光线/)
    assert.match(preview, /预计调用 1 次/)
    assert.match(preview, /qwen3-vl-plus/)
    assert.match(preview, /费用未知/)
    await closeCanvasDetails(page)
    assert.deepEqual((await tasks()).map(t => t.task_id), initial.map(t => t.task_id))
    await chooseCopy()
  }
  assert.deepEqual(await reports(), [])
  assert.deepEqual((await read(controls)).check_calls, [])
  const accepted = page.waitForResponse(r => r.url().includes('/checks/') && r.request().method() === 'POST')
  await button('验收内容').click()
  const response = await accepted
  assert.equal(response.request().postDataJSON().expected_calls, 1)
  const { data } = await response.json()
  for (let i = 0; i < 100 && !(await reports())[0]?.results.length; i++) await page.waitForTimeout(200)
  const [report] = await reports()
  console.log('验收', report.id, report.content, report.executions, report.basis.target_card_id)
  assert.equal(report.id, data.id)
  assert.deepEqual(report.items.filter(i => i.enabled).map(i => i.requirement), corridor ? ['第三次落手前保持背身'] : ['确认画面光线'])
  assert.equal(report.content.file_id, second.file_id)
  assert.equal(report.basis.target_card_id, copy.id)
  assert.deepEqual(report.results.map(row => row.outcome), ['nonconforming'])
  await page.reload()
  const final = await read(controls)
  console.log('实收', final.check_calls.map(c => c.pixels))
  assert.equal(final.check_calls.length, 1)
  const [received] = final.check_calls
  assert.deepEqual(received.pixels, [[0, 128, 128]])
  assert.deepEqual(received.audio, [false])
  assert.equal(received.duration_ms, 8000)
  for (const key of ['video_posts', 'video_queries', 'video_downloads', 'media_calls']) assert.deepEqual(final[key], calls[key])
  const newTasks = (await tasks()).filter(t => !initial.some(old => old.task_id === t.task_id))
  console.log('验收任务', newTasks.map(t => [t.task_id, t.status]))
  assert.deepEqual(newTasks.map(t => t.status), ['succeeded'])
  const reopened = (await read(b())).document
  assert.deepEqual(selection(reopened), second)
  assert.deepEqual(reopened.edges, edges)
  assert.deepEqual(reopened.input_order, input_order)
  assert.deepEqual(reopened.cards.find(c => c.id === copy.id), copy)
  assert.deepEqual(reopened.cards.find(c => c.id === 'check').acceptance_requirements,
    before.cards.find(c => c.id === 'check').acceptance_requirements)
  assert.deepEqual(await reports(), [report])
  assert.deepEqual(await download(copy.file_id), original)
  assert.deepEqual((await runtime()).runs, current.runs)
  assert.equal((await runtime()).current_outputs[second.card_id][0].file_id, fourth.file_id)
  assert.equal((await precheck()).input.video_media.frames.first.file_id, check.input.video_media.frames.first.file_id)
  if (process.argv.includes('--delete-output') || process.argv.includes('--delete-note')) {
    const { verifyOutputDeletion, verifyNewReport } = await import('./outputDeletion.mjs')
    if (process.argv.includes('--delete-note')) {
      await verifyNewReport({ page, api, read, b, save, copy, reports, third: versions[2] })
    }
    return verifyOutputDeletion({ page, b, read, runtime, download, controls, api, versions, tasks })
  }
  if (process.argv.includes('--file-impacts')) {
    if (process.argv.includes('--estimates')) {
      // 再留两件普通历史，供同单对照与备注制样。
      await publish('orange')
      await publish('purple')
    }
    const { verifyFileImpacts } = await import('./fileImpacts.mjs')
    const release = process.argv.includes('--delete-report')
    const frame = check.input.video_media.frames.first.file_id
    const bytes = release && await download(frame)
    await verifyFileImpacts({ page, b, read, save, controls, api, copy, reports, report, versions, tasks, download, alternate: versions[0].file_id })
    if (process.argv.includes('--replay-batch')) {
      // 文件管理验明生成调用为零后，回到原画布主动生成新版本，再重放原批次。
      const path = api + '/api/v1/studio/files/'
      const originalId = (await read(path + 'deletion/batches')).older_batch_id
      const query = path + 'deletion/batches?batch_id=' + originalId
      const receipt = await read(query)
      await publish('orange')
      const fresh = versions.at(-1).file_id
      const bytesAfter = await download(fresh)
      const callsAfter = await read(controls)
      assert.ok(!Object.hasOwn(receipt.results, fresh))
      assert.equal((await page.request.post(path + 'deletion/batches/' + receipt.batch_id, {
        data: { revisions: { [fresh]: '0'.repeat(64) } },
      })).status(), 409)
      assert.deepEqual(await read(query), receipt)
      assert.deepEqual(await download(fresh), bytesAfter)
      assert.deepEqual((await read(controls)).video_posts, callsAfter.video_posts)
      console.log('新生成原件未加入原申请', fresh)
    }
    if (release) {
      const document = (await read(b())).document
      assert.deepEqual(selection(document), second)
      assert.deepEqual(await download(second.file_id), original)
      for (const version of [versions[0], versions[2]]) {
        const node = current.runs.find(run => run.id === version.run_id).nodes[0]
        node.output_deletions = { [version.file_id]: 'deleted' }
        node.outputs[0].available = false
      }
      assert.deepEqual((await runtime()).runs, current.runs)
      assert.equal(document.cards.find(card => card.file_id === frame).frame_origin.source_file_id, versions[2].file_id)
      assert.equal((await precheck()).input.video_media.frames.first.file_id, frame)
      assert.deepEqual(await download(frame), bytes)
    }
    return
  }
  if (corridor) return report
  if (!process.argv.includes('--replace-check')) return

  const originalRequest = response.request().postDataJSON()
  const replay = async (status, data = originalRequest) => {
    const result = await page.request.post(response.url(), { data })
    assert.equal(result.status(), status)
    if (status === 200) assert.equal((await result.json()).data.id, report.id)
    if (status === 409) assert.match(await result.text(), /内容或验收配置已变/)
    assert.deepEqual(await reports(), [report])
    assert.deepEqual((await read(controls)).check_calls, final.check_calls)
    assert.equal((await tasks()).length, initial.length + 1)
  }
  const setAccess = async denied_actions => {
    const result = await page.request.post(controls, { data: { subject: ['default', 'admin'], denied_actions } })
    assert.ok(result.ok())
  }
  await setAccess(['execute'])
  try {
    await replay(403)
  } finally {
    await setAccess([])
  }

  const third = versions[2]
  const draft = await read(b())
  draft.document.cards.find(card => card.id === copy.id).file_id = third.file_id
  await save(b, draft)
  // 同号只能取回原回执，另一次提交不得复用旧确认依据。
  await replay(200)
  await replay(409, { ...originalRequest, request_id: crypto.randomUUID() })
  await page.reload()
  const details = await openCanvasCard(page, copy.id)
  const origin = await details.getByText(new RegExp(second.run_id)).first().innerText()
  assert.match(origin, /卡片原始来源/)
  await details.getByText('当前内容 · ' + third.file_id, { exact: true }).waitFor()
  await closeCanvasDetails(page)
  await chooseCopy()
  assert.deepEqual(await reports(), [report])
  assert.deepEqual((await read(controls)).check_calls, final.check_calls)
  await page.getByRole('dialog', { name: '验收卡' }).getByText(third.file_id, { exact: true }).waitFor()
  const acceptance = page.waitForResponse(r => r.url().includes('/checks/') && r.request().method() === 'POST')
  await button('验收内容').click()
  const receipt = await acceptance
  assert.equal(receipt.request().postDataJSON().expected_calls, 1)
  const nextReceipt = (await receipt.json()).data
  for (let i = 0; i < 100 && !(await reports()).some(r => r.id !== report.id && r.results.length); i++) await page.waitForTimeout(200)
  await page.reload()
  const all = await reports()
  assert.equal(all.length, 2)
  assert.deepEqual(all.find(r => r.id === report.id), report)
  const next = all.find(r => r.id !== report.id)
  const receivedAgain = await read(controls)
  const extra = (await tasks()).filter(t => ![...initial, ...newTasks].some(old => old.task_id === t.task_id))
  console.log('换料', next.id, next.content, extra.map(t => [t.task_id, t.status]), receivedAgain.check_calls.map(c => c.pixels))
  assert.deepEqual(extra.map(t => t.status), ['succeeded'])
  assert.equal(next.id, nextReceipt.id)
  assert.ok(next.basis.revision > report.basis.revision)
  assert.equal(node.basis.input.text, '门前连续跟拍，敲门三声')
  assert.equal(node.basis.input.text, calls.media_calls[2].body.prompt)
  assert.equal(node.outputs[0].file_id, second.file_id)
  for (const [row, version] of [[report, second], [next, third]]) {
    assert.equal(row.content.file_id, version.file_id)
    assert.equal(row.content.card_id, copy.id)
    assert.equal(row.results[0].observed_media[0].file_id, version.file_id)
    assert.equal(row.basis.model_id, null)
    assert.equal(row.basis.input.text, '')
    assert.deepEqual(row.basis.input.used, [])
  }
  assert.deepEqual(next.results.map(r => r.outcome), ['risk'])
  // lime 经 yuv420p 编解码后首帧绿色为 254。
  assert.deepEqual(receivedAgain.check_calls, [received, { ...received, pixels: [[0, 254, 0]] }])
  for (const key of ['video_posts', 'video_queries', 'video_downloads', 'media_calls']) assert.deepEqual(receivedAgain[key], calls[key])
  const changed = (await read(b())).document
  assert.deepEqual(changed.cards.find(c => c.id === copy.id), { ...copy, file_id: third.file_id })
  assert.deepEqual(selection(changed), second)
  assert.deepEqual((await runtime()).runs, current.runs)
  assert.deepEqual(await download(second.file_id), original)
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '检查记录' }).click()
  const panel = page.getByRole('region', { name: '检查报告', exact: true })
  await panel.getByText(new RegExp(third.file_id)).first().waitFor({ timeout: 6000 })
  await page.getByRole('combobox', { name: '选择检查报告' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(new RegExp('修订 ' + report.basis.revision + '$')).click()
  await panel.getByText('内容已变化，原结论待复核').first().waitFor({ timeout: 6000 })
  await panel.getByText(/本报告固定依据/).click()
  await panel.getByText(second.file_id, { exact: true }).waitFor()
  assert.deepEqual((await read(controls)).check_calls, receivedAgain.check_calls)
}
