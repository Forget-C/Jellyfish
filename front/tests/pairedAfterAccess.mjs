import assert from 'node:assert/strict'

export async function checkAfterAccess({ page, b, read, send, controls, tasks, card, runtime, after, studio, made }) {
  // 租户管理员独立拥有文件管理资格，撤项目权限用普通成员复建。
  const control = changes => send(controls, { subject: ['default', 'artist'], ...changes })
  const until = async predicate => {
    for (let i = 0; i < 150; i++) {
      if (await predicate()) return
      await page.waitForTimeout(150)
    }
    assert.fail(String(predicate))
  }
  console.log('B 首段新增三次独立授权，轮询撤权、发布前撤权、合法恢复，预计提交和查询各三次、下载两次')
  await control({ hold_first_poll: true, media_cancel_reply: 'accepted' })
  const { preview_token } = await read(b('/precheck'), { card_id: card })
  const request = { request_id: crypto.randomUUID(), preview_token }
  const receipt = await read(b('/runs'), request)
  const [id] = receipt.task_ids
  const result = () => read(tasks + '/' + id + '/result')
  await until(async () => (await read(controls)).held_video === 'storyboard-video-3')
  assert.deepEqual((await read(controls)).video_downloads, after.video_downloads)
  await control({ denied_task: id, hold_first_poll: false })
  await until(async () => ['failed', 'succeeded'].includes((await result()).status))
  const failed = await result()
  console.log('轮询撤权', receipt.request_id, receipt.run_id, id, failed.status, failed.error_code, (await read(controls)).video_downloads)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error_code, 'task_access_denied')
  assert.deepEqual(failed.outputs, [])
  assert.deepEqual(await read(b('/run-receipt'), request), receipt)
  assert.deepEqual((await read(b('/runtime'))).current_outputs, runtime.current_outputs)
  assert.deepEqual((await read(controls)).video_downloads, after.video_downloads)
  const context = { b, read, controls, control, until, tasks, card, runtime }
  const history = await interrupted({ ...context, revoke: true })
  const file = studio + '/files/' + history.file + '/download'
  const task = tasks + '/' + history.receipt.task_ids[0] + '/result'
  const lookup = (url = b('/run-receipt')) => page.request.post(url, { data: history.request })
  const denied = async (pending, status) => {
    const response = await pending
    assert.equal(response.status(), status, new URL(response.url()).pathname)
    const body = await response.text()
    for (const secret of [history.file, made.file_id, history.receipt.run_id, '敲门三声']) {
      assert.ok(!body.includes(secret))
    }
  }
  const red = await (await page.request.get(studio + '/files/' + made.file_id + '/download')).body()
  assert.deepEqual(await (await page.request.get(file)).body(), red)
  const project = crypto.randomUUID()
  await send(studio + '/projects', { id: project, name: project, style: '真人都市' })
  await denied(lookup(b('/run-receipt').replace('canvas-project', project)), 404)
  const { document, revision } = await read(b())
  const position = document.cards.find(c => c.id === history.receipt.production.shot_card_id)
    .production_positions.find(p => p.position_id === history.receipt.production.position_id)
  position.selection = { ...made, run_id: history.receipt.run_id, file_id: history.file }
  const select = () => page.request.put(b(), { data: { document, expected_revision: revision, request_id: crypto.randomUUID() } })
  await control({ subject: ['default', 'reader'] })
  await denied(lookup(), 409)
  await denied(select(), 403)
  for (const [scope, status] of [[{ denied_projects: ['canvas-project'] }, 403], [{ subject: ['other', 'admin'] }, 404]]) {
    await control(scope)
    await denied(lookup(), status)
    await denied(page.request.get(b('/runtime')), status)
    await denied(page.request.get(task), 404)
    await denied(page.request.get(file), 404)
  }
  await control({})
  const invalid = await select()
  assert.equal(invalid.status(), 422)
  assert.match(await invalid.text(), /INVALID_SHOT_SELECTION/)
  assert.deepEqual(await read(b('/run-receipt'), history.request), history.receipt)
  assert.equal((await read(task)).outputs[0].file_id, history.file)
  assert.deepEqual(await (await page.request.get(file)).body(), red)
  const recovered = await interrupted({ ...context, revoke: false })
  assert.deepEqual(await (await page.request.get(studio + '/files/' + recovered.file + '/download')).body(), red)
  await page.reload()
  const final = await read(b('/runtime'))
  assert.equal(final.runs.length, 4)
  const [deniedNode] = final.runs.find(r => r.id === receipt.run_id).nodes
  assert.deepEqual([deniedNode.task_id, deniedNode.status, deniedNode.outputs, deniedNode.result_set_id],
    [id, 'failed', [], null])
  assert.deepEqual(final.current_outputs[card].map(o => o.file_id), [recovered.file])
  assert.equal(new Set([made.file_id, history.file, recovered.file]).size, 3)
  for (const item of [history, recovered]) {
    assert.deepEqual(await read(b('/run-receipt'), item.request), item.receipt)
  }
  assert.deepEqual(await read(b('/run-receipt'), request), receipt)
  await control({ subject: ['default', 'admin'] })
  const now = await read(controls)
  assert.deepEqual(now.video_queries, [...after.video_queries, ...[3, 4, 5].map(n => '/ent/v2/tasks/storyboard-video-' + n + '/creations')])
  assert.deepEqual(now.video_downloads, [...after.video_downloads, '/storyboard.mp4', '/storyboard.mp4'])
  assert.deepEqual(now.video_posts, [...after.video_posts, ...Array(3).fill('/ent/v2/text2video')])
  assert.deepEqual(now.media_calls, [...after.media_calls, ...Array(3).fill(after.media_calls[1])])
}

// 发布事务中断后，已登记原件只保留为历史，恢复执行须重新核权。
async function interrupted({ b, read, controls, control, until, tasks, card, runtime, revoke }) {
  await control({ pause_publication: true })
  const { preview_token } = await read(b('/precheck'), { card_id: card })
  const request = { request_id: crypto.randomUUID(), preview_token }
  const receipt = await read(b('/runs'), request)
  const [id] = receipt.task_ids
  const result = () => read(tasks + '/' + id + '/result')
  await until(async () => (await read(controls)).archive_faults.includes('publish'))
  const saving = await result()
  console.log('等待发布', receipt.request_id, receipt.run_id, id, saving.status, saving.stage, saving.outputs.map(o => o.file_id))
  assert.equal(saving.stage, 'saving')
  assert.equal(saving.outputs.length, 1)
  assert.deepEqual((await read(b('/runtime'))).current_outputs, runtime.current_outputs)
  await control({ pause_worker: false, denied_task: revoke ? id : null })
  await until(async () => ['failed', 'succeeded'].includes((await result()).status))
  const done = await result()
  assert.equal(done.status, revoke ? 'failed' : 'succeeded')
  assert.equal(done.error_code, revoke ? 'task_access_denied' : null)
  assert.equal(saving.outputs[0].delivery_status, null)
  assert.equal(saving.outputs[0].delivery_reason, null)
  assert.deepEqual(done.outputs, revoke ? saving.outputs : [
    { ...saving.outputs[0], delivery_status: 'published', delivery_reason: 'canvas_history' },
  ])
  assert.deepEqual(await read(b('/run-receipt'), request), receipt)
  const current = await read(b('/runtime'))
  const [node] = current.runs.find(r => r.id === receipt.run_id).nodes
  assert.equal(node.task_id, id)
  assert.equal(node.current_output_updated, !revoke)
  assert.equal(Boolean(node.result_set_id), !revoke)
  assert.equal(node.outputs[0].file_id, done.outputs[0].file_id)
  if (revoke) assert.deepEqual(current.current_outputs, runtime.current_outputs)
  console.log('恢复', done.status, node.result_set_id, node.outputs[0].file_id)
  return { receipt, request, file: node.outputs[0].file_id }
}
