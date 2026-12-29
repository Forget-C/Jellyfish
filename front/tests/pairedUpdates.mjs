import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

export async function pairedUpdates({ page, b, read, shot, made, trial, player, expectVideo, device, fixture, tasks, detail, controls }) {
  const plan = await read(detail)
  const old = await readFile(fixture + '/sample.mp4')
  const paused = await device()
  const compare = await device()
  await compare.clock.install()
  const handoff = await device()
  const button = (tab, name) => tab.getByRole('button', { name, exact: true }).first()
  const click = async (tab, name) => button(tab, name).click({ timeout: 8000 })
  for (const tab of [paused, compare, handoff]) {
    await tab.goto(page.url())
    await click(tab, '画布成果')
  }
  for (const name of ['设计预览', '全画布', '正式连播']) await click(paused, name)
  await expectVideo(made, false, paused)
  const pausedPlayer = paused.getByRole('region', { name: '实际成果' })
  await pausedPlayer.press('Space')
  await expectVideo(made, true, paused)
  await click(paused, '试看 · ' + trial.file_id.slice(0, 8))
  await expectVideo(trial, true, paused)
  await pausedPlayer.focus()
  await click(compare, '镜头选片')
  await click(compare, '试看 · ' + made.file_id.slice(0, 8))
  await click(compare, '对比 · ' + trial.file_id.slice(0, 8))
  const previews = compare.locator('.generation-files-list video[data-preview-file-id]')
  const ids = () => previews.evaluateAll(all => all.map(el => el.dataset.previewFileId))
  assert.deepEqual(await ids(), [made.file_id, trial.file_id])
  const exports = []
  handoff.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/files/export')) {
      exports.push(request.postDataJSON().file_ids)
    }
  })
  await click(handoff, '原件交接')
  await click(handoff, '核对原件')
  const download = button(handoff, '下载原件')
  await download.focus()
  await player.focus()
  const before = await read(controls)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=cyan:s=128x128:r=10:d=8', '-c:v', 'libx264', fixture + '/sample.mp4'])
  const { preview_token } = await read(b('/precheck'), { card_id: made.card_id })
  await player.press('Space')
  await expectVideo(trial, false)
  const playing = await player.locator('video').elementHandle()
  const started = await playing.evaluate(video => video.currentTime)
  const receipt = await read(b('/runs'), { preview_token, request_id: crypto.randomUUID() })
  let runtime
  for (let i = 0; i < 120; i++) {
    runtime = await read(b('/runtime'))
    if (runtime.runs.find(r => r.id === receipt.run_id)?.lifecycle === 'finished') break
    await page.waitForTimeout(250)
  }
  assert.deepEqual(runtime.runs.map(r => r.id), [made.run_id, receipt.run_id])
  const node = runtime.runs[1].nodes[0]
  assert.ok(node.current_output_updated && node.result_set_id)
  assert.deepEqual(receipt.task_ids, [node.task_id])
  const latest = { ...made, run_id: receipt.run_id, file_id: node.outputs[0].file_id }
  assert.notEqual(latest.file_id, made.file_id)
  const after = await read(controls)
  assert.deepEqual(after.media_calls, [...before.media_calls, before.media_calls.at(-1)])
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(after[key].length, before[key].length + 1)
  console.log('第二次发布', latest, node.task_id, node.result_set_id)
  for (const tab of [page, paused, compare, handoff]) await tab.getByText('有新成果', { exact: true }).waitFor({ timeout: 7000 })
  const saved = await read(b())
  saved.document.cards.find(c => c.id === shot.id).production_positions[0].selection = latest
  await read(b(), { expected_revision: saved.revision, request_id: crypto.randomUUID(), document: saved.document }, 'PUT')
  const changed = await read(b())
  assert.deepEqual(changed.document, saved.document)
  const baseline = await read(tasks)
  for (const tab of [page, paused, compare, handoff]) await tab.getByText('正式选片已更新', { exact: true }).waitFor({ timeout: 7000 })
  await expectVideo(trial, false)
  await expectVideo(trial, true, paused)
  for (const el of [player, pausedPlayer, download]) assert.ok(await el.evaluate(node => node === document.activeElement))
  const currentTime = await playing.evaluate(video => video.isConnected && !video.paused && video.currentTime)
  assert.ok(currentTime > started)
  console.log('新成果到达后仍在播放', trial.file_id, started, currentTime)
  await player.press('Space')
  await expectVideo(trial, true)
  assert.deepEqual(await ids(), [made.file_id, trial.file_id])
  assert.deepEqual(exports, [])
  const event = handoff.waitForEvent('download')
  await download.click()
  const file = await event
  assert.deepEqual(exports, [[made.file_id]])
  assert.ok(file.suggestedFilename().includes(made.file_id.slice(0, 8)))
  assert.deepEqual(await readFile(await file.path()), old)
  await click(handoff, '附制作说明')
  const note = handoff.getByRole('textbox', { name: '后期备注' }).first()
  // 暂停本窗口计时，避免一秒自动保存与撤销竞争。其他会话与服务端仍按实时时间工作。
  await compare.clock.pauseAt(new Date(Date.now() + 1000))
  try {
    const material = compare.getByRole('textbox', { name: /素材备注/ }).first()
    const reload = button(compare, '返回最新正式选片')
    await material.fill('本地修改尚未提交')
    await compare.getByText('请先保存并确认画布更改', { exact: true }).waitFor({ timeout: 4000 })
    assert.ok(await reload.isDisabled())
    await button(compare, '撤销操作').press('Enter')
    assert.equal(await material.inputValue(), '')
    assert.ok(await reload.isEnabled())
  } finally { await compare.clock.resume() }
  await compare.getByText('实际连续性', { exact: true }).first().click()
  const observation = compare.getByRole('textbox', { name: /实际观察/ }).first()
  for (const [tab, input, reason] of [[handoff, note, '后期备注'], [compare, observation, '未确认手记']]) {
    await input.fill('保留这个版本')
    await click(tab, '返回最新正式选片')
    await tab.getByText('切换将清空本次' + reason, { exact: true }).waitFor({ timeout: 3000 })
    await click(tab, '取消切换')
    assert.equal(await input.inputValue(), '保留这个版本')
    await click(tab, '返回最新正式选片')
    await click(tab, '清空并切换')
    await input.waitFor({ state: 'hidden' })
  }
  await click(page, '返回最新正式选片')
  await expectVideo(latest, true)
  await page.reload()
  for (const name of ['画布成果', '设计预览', '全画布', '正式连播']) await click(page, name)
  await expectVideo(latest, false)
  assert.deepEqual(await read(b()), changed)
  assert.deepEqual(await read(detail), plan)
  assert.deepEqual(await read(tasks), baseline)
  assert.deepEqual((await read(b('/runtime'))).runs, runtime.runs)
  for (const key of ['media_calls', 'video_posts', 'video_queries', 'video_downloads']) assert.deepEqual((await read(controls))[key], after[key])
  console.log('交接重开', changed.revision, file.suggestedFilename())
}
