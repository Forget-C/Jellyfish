import assert from 'node:assert/strict'
import { requireAssistantTestDatabase } from './assistantTestDatabase.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { execFileSync } from 'node:child_process'
import { readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
requireAssistantTestDatabase()
const fixture = join(process.env.JELLYFISH_BROWSER_OUTPUT, 'sample.mp4')
const received = []
const provider = await startAssistant(messages => {
  received.push(messages)
  const calls = [['load_canvas_skill', { skill_id: 'shot-staging' }], ['read_canvas', { view: 'detail', include_history: true }]]
  const next = calls.find(([name]) => !messages.some(m => m.tool_call_id === name))
  return next ? { role: 'assistant', tool_calls: [{ id: next[0], index: 0, type: 'function',
    function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: 'assistant', content: '请核对补镜版本' }
})
const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'assistant-selection-', port: 37578, apiPort: 38578,
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url,
    CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
}).catch(error => { provider.close(); throw error })
async function verifyAssistantSelection() {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const query = '?project_id=canvas-project'
  await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '旧雨', index: 1, raw_text: '雨停。' })
  const { id, document } = await send(studio + '/chapters/trial/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const path = (suffix = '') => studio + '/generation-canvases/' + id + suffix + query
  const save = ({ revision, document }) => send(path(), { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  const shot = { id: 'door', name: '补镜', type: 'direction.shot',
    production_positions: [{ position_id: 'full', purpose: 'video' }],
    alternatives: [{ alternative_id: 'night', replaces: 'whole', production_positions: [{ position_id: 'rain', purpose: 'segment' }] }],
    productions: [{ model_card_id: 'sun', position_id: 'full', role: 'segment' }, { model_card_id: 'night', position_id: 'rain', role: 'segment' }] }
  document.cards.push(shot, ...shot.productions.map(({ model_card_id }) => ({ id: model_card_id, type: 'model.video',
    model_id: 'story-video-model', config: { seconds: 5, resolution: '720p', ratio: '16:9' },
    prompt: { segments: [{ kind: 'text', id: 't', text: '雨夜' }] } })))
  await save({ revision: 0, document })
  const versions = []
  const runtime = () => send(path('/runtime'))
  for (const color of ['blue', 'yellow', 'green', 'red']) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:d=5', '-c:v', 'libx264', fixture])
    const card_id = versions.length ? 'night' : 'sun'
    const { preview_token, diagnostics } = await send(path('/precheck'), { card_id })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const { run_id } = await send(path('/runs'), { request_id: crypto.randomUUID(), preview_token })
    let run
    for (let i = 0; i < 120; i++) {
      run = (await runtime()).runs.find(item => item.id === run_id)
      if (run?.lifecycle === 'finished') break
      await page.waitForTimeout(250)
    }
    assert.equal(run.production.position_id, versions.length ? 'rain' : 'full')
    assert.equal(run.nodes[0].status, 'succeeded')
    const download = await page.request.get(studio + '/files/' + run.nodes[0].outputs[0].file_id + '/download')
    assert.deepEqual(await download.body(), await readFile(fixture))
    versions.push({ card_id, run_id, position: 0, modality: 'video', file_id: run.nodes[0].outputs[0].file_id })
  }
  const [whole, second, third, fourth] = versions
  const node = (await runtime()).runs.find(run => run.id === third.run_id).nodes[0]
  const frame = await send(path('/video-frames'), { request_id: crypto.randomUUID(), source_card_id: third.card_id,
    source_file_id: third.file_id, at_ms: 0, result: { run_id: third.run_id, node_id: node.id, position: 0 } })
  const initial = await send(path())
  const copy = await send(path('/video-frames'), { request_id: crypto.randomUUID(), source_card_id: third.card_id,
    source_file_id: third.file_id, at_ms: 0, result: { run_id: third.run_id, node_id: node.id, position: 0 } })
  assert.notEqual(copy.file_id, frame.file_id)
  initial.document.cards.push(frame, { id: 'reuse', type: 'content.image', file_id: frame.file_id },
    { id: 'other', type: 'content.image', file_id: copy.file_id })
  await save(initial)
  await send(path('/assistant/model'), { model_id: 'canvas-project-text' }, 'PATCH')
  await page.goto(origin + '/projects/canvas-project/chapters/trial/canvases/' + id)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 12000 })
  await page.getByRole('button', { name: '打开画布助手' }).click({ timeout: 60000 })
  const contentOnly = process.argv.includes('--content-only')
  await page.getByRole('textbox', { name: '给画布助手发消息' }).fill(contentOnly
    ? '当前画布 · 核对 other' : '当前画布 · 帮我给补镜选片，并核对 reuse 和 other')
  await click('发送消息')
  await page.getByText('请核对补镜版本').first().waitFor()
  if (contentOnly) {
    await click('准备文件清单')
    await page.getByRole('checkbox', { name: copy.file_id }).waitFor({ timeout: 5000 })
    assert.equal(await page.getByRole('checkbox', { name: frame.file_id }).count(), 0)
    const changed = await send(path())
    changed.document.cards.find(card => card.id === 'other').file_id = frame.file_id
    await save(changed)
    await page.reload()
    await click('打开画布助手')
    await page.getByText('请核对补镜版本').first().waitFor()
    assert.equal(await page.getByRole('button', { name: '准备文件清单' }).count(), 0)
    assert.equal(received.length, 3)
    return
  }
  const current = async () => (await send(path())).document.cards.find(c => c.id === 'door')
  assert.ok(!(await current()).alternatives[0].production_positions[0].selection)
  await page.getByRole('button', { name: '选择拍法、位置和版本' }).click({ timeout: 4000 })
  for (const version of versions) {
    const row = page.getByRole('button', { name: '查看运行 · ' + version.run_id }).locator('..')
    assert.match(await row.innerText(), version === whole || version === fourth ? /当前输出/ : /历史版本/)
  }
  const saved = () => page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await click('选用 · ' + second.file_id)
  await saved()
  assert.deepEqual((await current()).alternatives[0].production_positions[0].selection, second)
  await click('选用 · ' + whole.file_id)
  await saved()
  await click('替换 · ' + third.file_id)
  await saved()
  assert.deepEqual((await current()).alternatives[0].production_positions[0].selection, third)
  await click('替换 · ' + second.file_id)
  await saved()
  const verify = async official => {
    const shot = await current()
    assert.equal(!!shot.alternatives[0].is_official, official)
    assert.deepEqual(shot.production_positions[0].selection, whole)
    assert.deepEqual(shot.alternatives[0].production_positions[0].selection, second)
    assert.equal((await runtime()).current_outputs.night[0].file_id, fourth.file_id)
    assert.equal((await send(path())).document.cards.find(c => c.id === frame.id).frame_origin.source_file_id, third.file_id)
  }
  await verify(false)
  const handoff = page.getByRole('region', { name: '原件交接' })
  await handoff.getByText(frame.file_id, { exact: false }).waitFor({ timeout: 3500 })
  assert.ok((await handoff.innerText()).includes(third.file_id))
  assert.ok((await handoff.innerText()).includes(second.file_id))
  await page.getByRole('button', { name: '查看运行 · ' + third.run_id }).click({ timeout: 3000 })
  await page.locator('[data-history-node="' + node.id + '"]').waitFor()
  const callsBeforeReturn = received.length
  const view = () => page.locator('.generation-world').evaluate(world => [
    world.style.transform, ...Array.from(world.querySelectorAll('[data-card-id][data-selected="true"]'), card => card.dataset.cardId),
  ])
  const initialView = await view()
  await click('定位原卡')
  await page.locator('[data-card-id="night"]:focus').waitFor({ timeout: 4000 })
  await click('返回运行记录')
  await page.locator('[data-history-node="' + node.id + '"]').waitFor({ timeout: 4000 })
  assert.deepEqual(await view(), initialView)
  await page.getByRole('complementary', { name: '运行历史' }).getByRole('button', { name: '关闭详情' }).click({ timeout: 4000 })
  await page.getByRole('button', { name: '查看运行 · ' + third.run_id }).waitFor({ timeout: 4000 })
  await handoff.waitFor({ timeout: 4000 })
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '查看运行 · ' + third.run_id)
  console.log('原回复往返', id, third.run_id, node.task_id, initialView)
  assert.equal(received.length, callsBeforeReturn)
  await verify(false)
  const target = studio + '/files/' + second.file_id
  await page.getByRole('combobox', { name: '审批模式' }).click()
  await page.locator('.ant-select-item-option').getByText('自动审批明确请求', { exact: true }).click()
  await page.locator('.canvas-assistant-approval').getByText('自动审批', { exact: true }).waitFor()
  const writes = []
  page.context().on('request', req => {
    if (req.url().includes('/files') && !['GET', 'OPTIONS', 'HEAD'].includes(req.method())) writes.push(req.url())
  })
  const beforeUsage = await send(target)
  const usage = handoff.getByRole('button', { name: '可见文件用途 · ' + second.file_id })
  const composer = page.getByRole('textbox', { name: '给画布助手发消息' })
  const guardFileReview = async (reply, focus) => {
    await composer.fill(reply)
    await click('发送消息')
    await page.getByText('永久删除须由本人在文件管理核对清单并确认。', { exact: true }).waitFor({ timeout: 4000 })
    assert.ok(await focus.evaluate(element => document.activeElement === element))
    assert.equal(received.length, callsBeforeReturn)
  }
  const { promise: waiting, resolve: resume } = Promise.withResolvers()
  const selectedFile = url => url.pathname.endsWith('/files/' + second.file_id)
  await page.route(selectedFile, async route => {
    await waiting
    await route.continue()
  }, { times: 1 })
  try {
    await Promise.all([page.waitForRequest(request => selectedFile(new URL(request.url())), { timeout: 5000 }), usage.click({ timeout: 3500 })])
    await guardFileReview('全部同意', handoff)
  } finally {
    resume()
  }
  const managerLink = handoff.getByRole('link', { name: '前往文件管理' })
  await managerLink.waitFor({ timeout: 5000 })
  const originalFile = async () => {
    const file = await page.request.get(target + '/download')
    assert.ok(file.ok())
    return file.body()
  }
  const originalBytes = await originalFile()
  assert.ok(originalBytes.length)
  for (const reply of ['全部同意', '帮我删掉']) {
    await guardFileReview(reply, managerLink)
    assert.deepEqual(await send(target), beforeUsage)
    assert.deepEqual(await originalFile(), originalBytes)
  }
  const [manager] = await Promise.all([page.waitForEvent('popup'), managerLink.click({ timeout: 4000 })])
  await manager.getByText('#' + second.file_id, { exact: true }).waitFor()
  assert.equal(new URL(manager.url()).searchParams.get('file'), second.file_id)
  const image = await send(studio + '/files/' + frame.file_id)
  const other = await send(studio + '/files/' + copy.file_id)
  assert.equal(image.name, other.name)
  const observed = (await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')).history.turns[0].read_cards
  assert.equal(observed.find(card => card.card_id === 'other').file_id, copy.file_id)
  assert.deepEqual(image.canvas_locations.map(row => row.card_id).sort(), [frame.id, 'reuse'].sort())
  assert.deepEqual(other.canvas_locations.map(row => row.card_id), ['other'])
  const frameUsage = handoff.getByRole('button', { name: '可见文件用途 · ' + frame.file_id })
  await frameUsage.click()
  await handoff.getByText(/可见位置 2 处/).waitFor({ timeout: 4000 })
  assert.equal(await managerLink.count(), 1)
  assert.equal(await managerLink.getAttribute('href'), '/files?file=' + frame.file_id)
  assert.ok(!(await handoff.innerText()).includes(copy.file_id))
  await manager.close()
  const prepare = handoff.getByRole('button', { name: '准备文件清单' })
  await prepare.click({ timeout: 3500 })
  const list = handoff.getByRole('region', { name: '核对原件' })
  const choose = file => list.getByRole('checkbox', { name: file.file_id })
  for (const file of [second, frame, copy]) await choose(file).check({ timeout: 5000 })
  assert.equal(await choose(frame).count(), 1)
  await list.getByRole('button', { name: '核对所选文件' }).click()
  for (const file of [second, frame, copy]) {
    const link = list.getByRole('link', { name: file.file_id })
    const [detailPage] = await Promise.all([page.waitForEvent('popup'), link.click({ timeout: 5000 })])
    await detailPage.getByText('#' + file.file_id, { exact: true }).waitFor()
    await detailPage.close()
  }
  assert.equal(await list.locator('a[href^="/files?file="]').count(), 3)
  const reviewLink = list.getByRole('link', { name: '前往文件管理核对清单' })
  const href = '/files?review=' + second.file_id + '&review=' + frame.file_id + '&review=' + copy.file_id + '&reviewSource=all'
  assert.equal(await reviewLink.getAttribute('href', { timeout: 4000 }), href)
  for (const reply of ['全部同意', '帮我删掉']) {
    await guardFileReview(reply, list)
    assert.equal(await reviewLink.getAttribute('href'), href)
    assert.equal(await list.locator('a[href^="/files?file="]').count(), 3)
    assert.deepEqual(await send(target), beforeUsage)
    assert.deepEqual(await originalFile(), originalBytes)
  }
  if (process.argv.includes('--review-files')) {
    const { reviewAssistantFiles } = await import('./assistantFileReview.mjs')
    await reviewAssistantFiles({
      page, list, ids: [second.file_id, frame.file_id, copy.file_id], send, studio, controls, received, writes,
      releaseSelection: async () => {
        const current = await send(path())
        delete current.document.cards.find(c => c.id === 'door').alternatives[0].production_positions[0].selection
        await save(current)
      },
    })
    await send(controls, { subject: ['default', 'artist'], denied_projects: ['canvas-project'] })
    const denied = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/files/' + frame.file_id))
    await page.goto(origin + href)
    assert.equal((await denied).status(), 404)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '查看明细' }).click({ timeout: 10000 })
    const noFile = dialog.locator('[data-review-id="' + frame.file_id + '"]')
    await noFile.getByText('无法读取文件详情').waitFor({ timeout: 8000 })
    assert.ok(await noFile.getByRole('checkbox').isDisabled())
    assert.equal(writes.length, 2)
    return
  }
  const [reviewPage] = await Promise.all([page.waitForEvent('popup'), reviewLink.click()])
  const unavailable = reviewPage.getByText('无法打开清单，请返回助手逐件核对。', { exact: true })
  const reviewRows = reviewPage.getByRole('dialog').locator('[data-review-id]')
  const showDetails = reviewPage.getByRole('dialog').getByRole('button', { name: '查看明细' })
  await showDetails.waitFor({ timeout: 15000 })
  await showDetails.click()
  await reviewRows.first().waitFor({ timeout: 6000 })
  if (await unavailable.isVisible()) {
    assert.equal(await reviewPage.getByRole('article').count(), 0)
  } else {
    assert.deepEqual(await reviewRows.evaluateAll(items => items.map(item => item.dataset.reviewId)),
      [second.file_id, frame.file_id, copy.file_id])
    assert.equal(await reviewPage.getByRole('dialog').getByRole('checkbox', { checked: true }).count(), 0)
  }
  for (const invalid of ['?review=', '?review=%2F']) {
    await reviewPage.goto(new URL('/files' + invalid, origin).href)
    await unavailable.waitFor({ timeout: 6000 })
    assert.equal(await reviewPage.getByRole('article').count(), 0)
  }
  await reviewPage.close()
  await list.getByRole('button', { name: '内容卡', exact: true }).click({ timeout: 3500 })
  await choose(copy).waitFor()
  assert.equal(await choose(second).count(), 0)
  assert.equal(await list.getByRole('link').count(), 0)
  assert.equal(await list.getByRole('checkbox', { checked: true }).count(), 0)
  await choose(frame).check()
  await choose(copy).check()
  // A transient transport failure must not turn the original pair into a one-file review.
  await page.route(url => url.pathname.endsWith('/files/' + copy.file_id), route => route.abort(), { times: 1 })
  await list.getByRole('button', { name: '核对所选文件' }).click()
  await list.getByRole('alert').waitFor({ timeout: 5000 })
  assert.equal(await list.getByRole('link').count(), 0)
  await list.getByRole('button', { name: '重新核对所选文件' }).click()
  assert.equal(await reviewLink.getAttribute('href'), '/files?review=' + frame.file_id + '&review=' + copy.file_id + '&reviewSource=content')
  await list.getByRole('button', { name: '取消清单' }).click()
  assert.equal(await list.count(), 0)
  await prepare.click()
  await choose(frame).check()
  // 让实际文件查询在撤权期间完成，随后恢复测试主体，避免画布轮询先卸载整个会话。
  const detail = url => url.pathname.endsWith('/files/' + frame.file_id)
  await page.route(detail, async route => {
    await send(controls, { subject: ['default', 'artist'], denied_projects: ['canvas-project'] })
    const response = await route.fetch()
    await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
    await route.fulfill({ response })
  }, { times: 1 })
  const [deniedList] = await Promise.all([
    page.waitForResponse(res => detail(new URL(res.url()))),
    list.getByRole('button', { name: '核对所选文件' }).click(),
  ])
  assert.equal(deniedList.status(), 404)
  const changed = page.getByText('当前身份已改变，请重新进入工作区。', { exact: true })
  await list.getByRole('alert').or(changed).first().waitFor({ timeout: 5000 })
  assert.equal(await list.locator('a, input').count(), 0)
  // 文件 404 同时可能触发身份重读。用恢复后的本人重新打开原回复，再独立复验单件撤权。
  await page.reload()
  await click('打开画布助手')
  await click('选择拍法、位置和版本')
  await frameUsage.click()
  await handoff.getByText(/可见位置 2 处/).waitFor({ timeout: 4000 })
  assert.deepEqual(writes, [])
  assert.equal(received.length, callsBeforeReturn)
  // 在点击后的真实请求发出前换主体，避免按钮先随原页面卸载。
  await page.route(detail, async route => {
    await send(controls, { subject: ['default', 'artist'], denied_projects: ['canvas-project'] })
    await route.continue()
  }, { times: 1 })
  // 回焦时重查主体可能卸载整个画布。两种提示都必须撤下上一次的用途和跳转。
  const [refused] = await Promise.all([
    page.waitForResponse(res => detail(new URL(res.url()))),
    frameUsage.click(),
  ])
  assert.equal(refused.status(), 404)
  await handoff.getByRole('alert').or(changed).first().waitFor({ timeout: 4000 })
  assert.equal(await handoff.locator('a, img, video').count(), 0)
  assert.equal(await handoff.getByText(/可见位置/).count(), 0)
  await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  const prior = await send(path())
  const replacement = structuredClone(prior.document)
  replacement.cards.find(card => card.id === 'door').alternatives[0].production_positions[0].selection = third
  const adopt = { request_id: crypto.randomUUID(), expected_revision: prior.revision, document: replacement }
  await send(controls, { subject: ['default', 'admin'], read_only: true })
  assert.deepEqual(await send(path()), prior)
  assert.equal((await page.request.put(path(), { data: adopt })).status(), 403)
  const snapshot = studio + '/chat/sessions/canvas/' + id + '/snapshot'
  await send(controls, { subject: ['other', 'admin'] })
  for (const url of [path(), snapshot, target, ...[frame, copy].map(file => studio + '/files/' + file.file_id + '/download')]) {
    const result = await page.request.get(url)
    assert.ok([403, 404].includes(result.status()), url + ' ' + result.status())
  }
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await send(path()), prior)
  assert.deepEqual((await send(target)).canvas_locations, beforeUsage.canvas_locations)
  await verify(false)
  await page.reload()
  await click('画布成果')
  await click('镜头选片')
  await click('试看 · ' + fourth.file_id.slice(0, 8))
  await verify(false)
  await click('结束试看')
  await click('切换为备选 1')
  await click('确认切换')
  await saved()
  await verify(true)
  assert.equal((await page.request.put(path(), { data: adopt })).status(), 409)
  await verify(true)
  await page.reload()
  await click('画布成果')
  await click('设计预览')
  await click('全画布')
  await click('正式连播')
  await page.waitForFunction(file => document.querySelector('[aria-label="实际成果"] video')?.currentSrc.includes(file), second.file_id)
  await verify(true)
  await page.reload()
  await click('画布成果')
  await click('镜头选片')
  await click('切回原拍法')
  await click('确认切换')
  await saved()
  await page.reload()
  await click('画布成果')
  await click('镜头选片')
  await page.getByText(/已选用 night/).waitFor()
  await verify(false)
  const before = await send(path())
  const history = await runtime()
  await click('原件交接')
  await handoff.getByRole('checkbox', { name: /备选 1/ }).check({ timeout: 4500 })
  await handoff.getByRole('checkbox', { name: /独立取帧/ }).check({ timeout: 4500 })
  await click('核对原件')
  const review = page.getByRole('region', { name: '核对原件' })
  const rows = review.getByRole('article')
  await rows.nth(2).waitFor({ timeout: 5000 })
  assert.equal(await rows.count(), 3)
  assert.ok((await rows.nth(2).innerText()).includes(third.file_id))
  for (const [index, file] of [whole, second, frame].entries()) {
    const original = await page.request.get(studio + '/files/' + file.file_id + '/download')
    assert.equal(original.status(), 200)
    const pending = page.waitForEvent('download', { timeout: 7000 })
    await rows.nth(index).getByRole('button', { name: '下载原件' }).click()
    const download = await pending
    assert.ok(download.suggestedFilename().includes(file.file_id.slice(0, 8)))
    assert.deepEqual(await readFile(await download.path()), await original.body())
  }
  assert.deepEqual(await send(path()), before)
  assert.deepEqual((await runtime()).runs, history.runs)
  await page.setViewportSize({ width: 390, height: 844 })
  await click('返回选择')
  await click('核对原件')
  const deniedDownloads = []
  page.on('download', file => deniedDownloads.push(file.suggestedFilename()))
  const framePath = join(output, 'media', frame.file_id + '.png')
  // 私有桶与本地目录使用同一个缺件时序。仅在本轮专用合成桶临时移位。
  const moveFrame = async missing => {
    if (!process.env.CANVAS_BROWSER_PRIVATE_BUCKET) {
      return missing ? rename(framePath, framePath + '.missing') : rename(framePath + '.missing', framePath)
    }
    execFileSync(process.env.CANVAS_TEST_PYTHON, ['-c', `
import boto3, os, pymysql, sys
from urllib.parse import urlsplit
url = urlsplit(os.environ['CANVAS_BROWSER_DATABASE_URL'])
bucket = os.environ['S3_BUCKET_NAME']
assert url.hostname == '127.0.0.1' and url.port == 33258 and url.path.startswith('/jellyfish_check_s12b58_')
assert bucket == 'jf58-' + url.path.split('_')[-1] and os.environ['S3_ENDPOINT_URL'] == 'http://127.0.0.1:39358'
with pymysql.connect(host=url.hostname, port=url.port, user=url.username, password=url.password, database=url.path[1:]) as db:
    with db.cursor() as cur:
        assert cur.execute("SELECT storage_key FROM files WHERE id=%s", (sys.argv[1],)) == 1
        key, = cur.fetchone()
client = boto3.client('s3', endpoint_url=os.environ['S3_ENDPOINT_URL'], region_name='us-east-1',
                      aws_access_key_id='synthuser', aws_secret_access_key='synthpass')
source, dest = key, key + '.missing'
if sys.argv[2] == 'restore':
    source, dest = dest, source
client.copy_object(Bucket=bucket, Key=dest, CopySource=dict(Bucket=bucket, Key=source))
client.delete_object(Bucket=bucket, Key=source)
`, frame.file_id, missing ? 'hide' : 'restore'])
  }
  const claim = url => url.pathname.includes('/files/export/')
  await page.route(claim, async route => {
    await moveFrame(true)
    await route.continue()
  }, { times: 1 })
  const [missing] = await Promise.all([
    page.waitForResponse(res => claim(new URL(res.url())) && res.request().method() === 'GET'),
    rows.nth(2).getByRole('button', { name: '下载原件' }).click(),
  ])
  assert.ok([404, 409].includes(missing.status()))
  await rows.nth(2).getByRole('alert').waitFor({ timeout: 4000 })
  assert.match(await rows.nth(2).innerText(), /原件不可用/)
  assert.equal(await review.getByRole('button', { name: '下载原件' }).count(), 2)
  await moveFrame(false)
  await page.route(claim, async route => {
    await send(controls, { subject: ['default', 'artist'], denied_projects: ['canvas-project'] })
    await route.continue()
  }, { times: 1 })
  const [denied] = await Promise.all([
    page.waitForResponse(res => claim(new URL(res.url())) && res.request().method() === 'GET'),
    rows.nth(1).getByRole('button', { name: '下载原件' }).click(),
  ])
  assert.equal(denied.status(), 403)
  assert.equal((await page.request.get(denied.url())).status(), 403)
  assert.equal(await handoff.locator('a[href]').count(), 0)
  assert.deepEqual(deniedDownloads, [])
  await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  await verify(false)
  const actual = await send(controls)
  assert.equal(actual.video_posts.length, 4)
  assert.equal(actual.check_calls.length, 0)
  assert.equal(received.length, 3)
  const [turn] = (await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')).history.turns
  assert.deepEqual(turn.read_cards.map(c => c.card_id).sort(), ['door', 'other', 'reuse'])
  console.log(id, turn.request_id, versions, frame.file_id, received.length, actual.video_posts.length, actual.check_calls.length)
}

try { await verifyAssistantSelection() } finally { await cleanup().finally(() => provider.close()) }
