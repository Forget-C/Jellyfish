import { verifySelectedOriginal } from './selectedOriginal.mjs'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { closeCanvasDetails, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

const received = []
export function recoveryAssistant() {
  return startAssistant(messages => {
    received.push(messages)
    const index = messages.find(m => m.tool_call_id === 'index')
    const cards = index ? JSON.parse(index.content).cards : []
    const calls = [
      ['skill', 'load_canvas_skill', { skill_id: 'shot-staging' }],
      ['index', 'read_canvas', { card_type: 'model.video', view: 'summary' }],
      ...cards.map(({ id }, i) => ['video' + i, 'read_canvas', { card_ids: [id], view: 'detail', include_history: true }]),
      ['shots', 'read_canvas', { card_type: 'direction.shot', view: 'detail' }],
    ]
    const next = calls.find(([name]) => !messages.some(m => m.tool_call_id === name))
    return next ? { role: 'assistant', tool_calls: [{ id: next[0], index: 0, type: 'function',
      function: { name: next[1], arguments: JSON.stringify(next[2]) } }] } : { role: 'assistant', content: '请核对接管前的运行' }
  })
}

export function journey({ page, other, send, read, endpoint, controls, api, studio, list, fixture, canvasUrl, videoOwners, stuntFile, path, detail }) {
  const receipts = []
  const sample = fixture + '/sample.mp4'
  function prepareMovie() {
    const color = ['blue', 'green', 'red'][receipts.length]
    const seconds = receipts.length === 1 ? 5 : 8
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=' + seconds, '-c:v', 'libx264', sample])
  }
  async function submit(url, command) {
    prepareMovie()
    return remember(command, await send(url, command))
  }
  async function remember(command, receipt) {
    const run = (await read(endpoint('/runtime'))).runs.find(r => r.id === receipt.run_id)
    receipts.push({ command, receipt, basis: run.nodes[0].basis, bytes: await readFile(sample) })
    return receipt
  }
  async function wait(check) {
    for (let i = 0; i < 380; i++) {
      if (await check(await read(controls))) return
      await page.waitForTimeout(100)
    }
    const { worker_error, archive_faults, video_queries, video_downloads } = await read(controls)
    console.log(worker_error, archive_faults, video_queries, video_downloads, (await read(endpoint('/runtime'))).runs.map(r => [r.id, r.nodes[0].status, r.nodes[0].error_message]))
    assert.fail('未到达 ' + check)
  }
  async function interrupt() {
    await send(controls, { hold_first_poll: true })
    prepareMovie()
    await closeCanvasDetails(page)
    const editor = await openCanvasCard(page, videoOwners[0].model_card_id)
    await editor.getByRole('button', { name: '预检运行', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '运行预检' })
    let accepted
    await page.route('**/runs?*', async route => {
      accepted = await route.fetch()
      await route.abort('internetdisconnected')
    }, { times: 1 })
    const lost = page.waitForEvent('requestfailed', r => r.url().includes('/runs?'))
    await dialog.getByRole('button', { name: /^(?:仍然)?生成视频$/ }).click()
    const request = await lost
    assert.ok(accepted.ok(), await accepted.text())
    await remember(request.postDataJSON(), (await accepted.json()).data)
    await page.getByRole('button', { name: '核实运行请求' }).waitFor()
    await wait(state => state.held_video === 'storyboard-video-3')
    await send(controls, { restart_worker: 'takeover', pause_worker: true })
    await wait(state => state.restarts === 1)
  }
  async function copyLatest() {
    const plan = await read(detail)
    const { scenes, objects } = (await read(path)).structured_script
    const script = { scenes, objects }
    script.scenes[0].items[0].text += '天色转暗。'
    const latest = await read(path, { structured_script: script }, 'PATCH')
    const copy = await read(detail + '/copies', { target_id: crypto.randomUUID(), name: '接管后新稿',
      revision: plan.revision, basis_version: plan.basis_version, chapter_version: latest.basis_version,
      requirements: false, statement: false, designs: false, objects: false })
    assert.notEqual(copy.id, plan.id)
    assert.notEqual(copy.basis_version, plan.basis_version)
    assert.deepEqual(copy.structured_script, latest.structured_script)
    assert.ok(!copy.first_delivery)
    assert.deepEqual(await read(path + '/shooting-plans/' + copy.id), copy)
    assert.deepEqual((await read(detail)).first_delivery, plan.first_delivery)
    console.log('副本', copy.id)
  }
  async function finish({ final, owner, frame, reports, evidence, counts, tasks, observed }) {
    console.log('接管', final.id, receipts.map(r => r.receipt.run_id))
    assert.equal(counts.video_posts.length, 3)
    assert.equal(counts.video_downloads.length, 2)
    const document = await resolveConflict({ page, read, list, canvasUrl, final, pending: receipts[2] })
    await send(controls, { archive_interruptions: true, pause_worker: false })
    await wait(async state => state.archive_faults.length === 4 && (await read(endpoint('/runtime'))).runs.every(r => r.lifecycle === 'finished'))
    await send(controls, { hold_first_poll: false })
    await wait(state => state.late_worker_done)
    const shot = document.cards.find(c => c.id === owner.id)
    assert.deepEqual(shot.production_positions.at(-1), owner.production_positions.at(-1))
    assert.equal(shot.productions.some(p => p.position_id === videoOwners[0].position_id), false)
    const files = []
    const { runs } = await read(endpoint('/runtime'))
    assert.equal(runs.length, 3)
    for (const [i, { command, receipt, basis, bytes }] of receipts.entries()) {
      const run = runs.find(r => r.id === receipt.run_id)
      assert.equal(run.lifecycle, 'finished')
      assert.deepEqual(run.production, receipt.production)
      const target = videoOwners[i % 2]
      assert.equal(run.production.position_id, target.position_id)
      assert.equal(receipt.card_id, target.model_card_id)
      assert.equal(receipt.request_id, command.request_id)
      assert.deepEqual(await read(endpoint('/run-receipt'), command), receipt)
      const [node] = run.nodes
      assert.equal(node.status, 'succeeded', node.error_message)
      assert.deepEqual(node.basis, basis)
      assert.deepEqual(receipt.task_ids, [node.task_id])
      const task = await read(api + '/api/v1/film/tasks/' + node.task_id + '/result')
      assert.equal(task.status, 'succeeded')
      assert.equal(task.generation_delivery.provider_task_id, 'storyboard-video-' + (i + 1))
      const file = node.outputs[0].file_id
      files.push(file)
      assert.deepEqual(task.outputs.map(o => o.file_id), [file])
      const url = studio + '/files/' + file
      const detail = await read(url)
      const picks = detail.usages.filter(u => u.usage_kind === 'canvas_content' && u.source_ref.startsWith(final.id + ':pick:'))
      console.log('请求、运行、任务、位置、结果、文件、选片', receipt.request_id, run.id, node.task_id,
        target.position_id, node.result_set_id, file, picks.map(p => p.source_ref))
      assert.equal(picks.length, i === 2 ? 0 : 1)
      if (i < 2) await verifySelectedOriginal({ page: other, read, studio }, final.id, file)
      else assert.ok(!detail.canvas_locations.some(row => row.kind === 'selection'))
      const download = await other.request.get(url + '/download')
      assert.ok(download.ok())
      assert.deepEqual(await download.body(), bytes)
    }
    assert.equal(new Set(files).size, 3)
    assert.equal(shot.alternatives[0].production_positions[0].selection.file_id, files[0])
    assert.equal(shot.production_positions.at(-1).selection.file_id, files[1])
    const follow = await read(endpoint('/precheck'), { card_id: 'follow' })
    assert.equal(follow.input.video_media.frames.first.file_id, frame.file_id)
    assert.equal((await other.request.delete(studio + '/files/' + frame.file_id)).status(), 409)
    await page.goto(list)
    await page.locator('a.chapter-canvas-open[href$="/canvases/' + final.id + '"]').click()
    await openCanvasCard(page, 'note')
    assert.equal(await page.getByRole('textbox', { name: '文本内容', exact: true }).inputValue(), '保留前段选片，尾段沿用')
    assert.deepEqual((await read(canvasUrl)).document, document)
    assert.deepEqual(await reports(), evidence)
    assert.deepEqual((await read(endpoint('/runtime'))).runs, runs)
    const finished = await read(api + '/api/v1/film/tasks')
    assert.deepEqual(finished.items.map(t => t.task_id).sort(), tasks.items.map(t => t.task_id).sort())
    assert.equal(finished.items.length, 5)
    assert.ok(finished.items.every(t => t.status === 'succeeded'))
    console.log('接管后', final.id, final.revision, frame.file_id, evidence[0].id, finished.items.map(t => t.task_id))
    const after = await read(controls)
    for (const key of observed.filter(k => !['video_queries', 'video_downloads'].includes(k)))
      assert.deepEqual(after[key], counts[key])
    assert.deepEqual(after.archive_faults, ['poll', 'download', 'save', 'publish'])
    assert.equal(after.check_calls.length, 1)
    assert.equal(after.analysis_calls.length, 1)
    const reference = await other.request.get(studio + '/files/' + stuntFile.id + '/download')
    assert.ok(reference.ok())
    const first = { path: '/ent/v2/text2video', body: { model: 'viduq2', prompt: '敲三声后停住', aspect_ratio: '16:9', duration: 8, resolution: '720p' } }
    const { images, ...params } = after.media_calls[1].body
    assert.deepEqual([after.media_calls[0], after.media_calls[2]], [first, first])
    assert.equal(after.media_calls[1].path, '/ent/v2/reference2video')
    assert.deepEqual(params, { model: 'viduq3-turbo', prompt: '手持追拍，不改正文[@1]', aspect_ratio: '16:9', duration: 5, seed: 37, resolution: '720p' })
    assert.equal(images.length, 1)
    assert.ok(images[0] === 'data:image/png;base64,' + (await reference.body()).toString('base64'))
    console.log(after.video_queries, after.video_downloads)
    assert.deepEqual(after.video_queries, [1, 2, 3, 3, 3, 3].map(n => '/ent/v2/tasks/storyboard-video-' + n + '/creations'))
    assert.deepEqual(after.video_downloads, Array(4).fill('/storyboard.mp4'))
    if (process.argv.includes('--assistant-handoff')) {
      await closeCanvasDetails(page)
      await read(endpoint('/assistant/model'), { model_id: 'canvas-project-text' }, 'PATCH')
      await page.reload()
      const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 12000 })
      await click('打开画布助手')
      await page.getByRole('textbox', { name: '给画布助手发消息' }).fill('当前画布 · 查回重分段之前的三次运行，核对选片和原件，不要生成')
      await click('发送消息')
      await page.getByText('请核对接管前的运行').first().waitFor({ timeout: 25000 })
      const pages = received.at(-1).filter(m => m.tool_call_id?.startsWith('video')).map(m => JSON.parse(m.content))
      const history = pages.flatMap(p => p.cards.flatMap(c => c.recent_runs ?? []))
      assert.equal(pages.length, 6)
      assert.equal(received.length, 10)
      console.log('查回', received.length, history.map(r => r.run_id))
      await click('选择拍法、位置和版本')
      const handoff = page.getByRole('region', { name: '原件交接' })
      const text = await handoff.innerText({ timeout: 5000 })
      console.log('交接', text)
      assert.ok(text.includes(files[0]) && text.includes(files[1]) && !text.includes(files[2]))
      await click('关闭画布助手')
      await click('画布成果')
      await click('原件交接')
      await handoff.getByRole('checkbox', { name: /备选 1/ }).check({ timeout: 4500 })
      await click('核对原件')
      const rows = page.getByRole('region', { name: '核对原件' }).getByRole('article')
      await rows.first().waitFor()
      assert.equal(await rows.filter({ hasText: '缺项' }).count(), 3)
      assert.equal(await rows.getByRole('button', { name: '下载原件' }).count(), 2)
      for (const i of [0, 1]) {
        const button = rows.filter({ hasText: files[i].slice(0, 8) }).getByRole('button', { name: '下载原件' })
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 12000 }), button.click({ timeout: 5000 }),
        ])
        assert.deepEqual(await readFile(await download.path()), receipts[i].bytes)
      }
      const claim = url => url.pathname.includes('/files/export/')
      const downloads = []
      page.on('download', file => downloads.push(file.suggestedFilename()))
      await page.route(claim, async route => {
        await send(controls, { subject: ['default', 'artist'], denied_projects: ['canvas-project'] })
        await route.continue()
      }, { times: 1 })
      try {
        const [denied] = await Promise.all([
          page.waitForResponse(res => claim(new URL(res.url())) && res.request().method() === 'GET'),
          rows.filter({ hasText: files[1].slice(0, 8) }).getByRole('button', { name: '下载原件' }).click(),
        ])
        assert.equal(denied.status(), 403)
        assert.equal((await page.request.get(denied.url())).status(), 403)
        assert.deepEqual(downloads, [])
      } finally {
        await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
      }
      await copyLatest()
      assert.equal(history.length, 3)
      for (const [i, { receipt }] of receipts.entries()) {
        assert.equal(history.find(r => r.run_id === receipt.run_id).outputs[0].file_id, files[i])
        assert.deepEqual(await read(endpoint('/runs'), receipts[i].command), receipt)
      }
      assert.deepEqual((await read(canvasUrl)).document, document)
      assert.deepEqual((await read(endpoint('/runtime'))).runs, runs)
      assert.deepEqual(await reports(), evidence)
      assert.deepEqual((await read(api + '/api/v1/film/tasks')).items.map(t => t.task_id).sort(), finished.items.map(t => t.task_id).sort())
      const end = await read(controls)
      for (const key of observed) assert.deepEqual(end[key], after[key])
    }
  }
  return { submit, interrupt, finish }
}

async function resolveConflict({ page, read, list, canvasUrl, final, pending }) {
  const open = async tab => {
    await tab.goto(list)
    await tab.locator('a.chapter-canvas-open[href$="/canvases/' + final.id + '"]').click()
    await tab.waitForURL('**/canvases/' + final.id)
  }
  await open(page)
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => window.open('about:blank'))
  const next = await popup
  next.setDefaultTimeout(12000)
  await open(next)
  await next.getByRole('button', { name: '取得编辑权' }).click()
  await page.getByText('此画布当前只读', { exact: true }).waitFor()
  const lookup = next.waitForResponse(r => r.url().includes('/run-receipt?'))
  await next.getByRole('button', { name: '核实运行请求' }).click()
  const response = await lookup
  assert.deepEqual(response.request().postDataJSON(), pending.command)
  assert.deepEqual((await response.json()).data, pending.receipt)
  await next.getByRole('button', { name: '取得编辑权' }).waitFor({ state: 'hidden' })
  await next.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  await openCanvasCard(next, 'note')
  console.log('接管详情', await next.locator('.wb-details:visible').innerText())
  const note = next.getByRole('textbox', { name: '文本内容', exact: true })
  assert.equal(await note.inputValue(), '保留前段选片')
  const document = structuredClone(final.document)
  document.cards.find(c => c.id === 'note').text = '保留前段选片，尾段沿用'
  await read(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: final.revision, document }, 'PUT')
  const pattern = '**/generation-canvases/' + final.id + '?*'
  const offline = next.waitForEvent('requestfailed', r => r.method() === 'GET' && r.url().includes('/generation-canvases/' + final.id + '?'))
  await next.route(pattern, route => route.request().method() === 'GET' ? route.abort('internetdisconnected') : route.continue())
  const conflict = next.waitForResponse(r => r.request().method() === 'PUT' && r.status() === 409)
  await note.fill('本地待确认')
  await conflict
  await offline
  await next.unroute(pattern)
  const dialog = next.getByRole('dialog', { name: '核对画布内容' })
  await dialog.getByRole('region', { name: '本地内容' }).filter({ hasText: '本地待确认' }).waitFor()
  await dialog.getByRole('button', { name: '保留本地并以最新修订保存' }).click()
  await dialog.getByRole('region', { name: '服务器内容' }).filter({ hasText: '尾段沿用' }).waitFor()
  await dialog.getByRole('button', { name: '使用服务器内容' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual((await read(canvasUrl)).document, document)
  await next.close()
  await page.goto(list)
  return document
}
