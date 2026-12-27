import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
const dir = await mkdtemp(tmpdir() + '/shot-conflict-')
const fixture = dir + '/sample.mp4'
const { api, studio, origin, device, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-conflict-', port: 29386, apiPort: 28386, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=128x128:r=10:d=8',
    '-c:v', 'libx264', '-threads', '1', '-movflags', '+faststart', fixture])
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = await context.newPage()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const cards = [...document.cards]
  const files = []
  for (const color of ['red', 'blue']) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:d=1',
      '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: color + '.mp4', mimeType: 'video/mp4', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    files.push({ card_id: color, file_id })
    cards.push({ id: color, type: 'content.video', file_id })
  }
  document.cards = [...cards, { id: 'door', name: '开门', type: 'direction.shot', production_positions: [
    { position_id: 'A', purpose: 'segment', external_sources: files },
  ] }, { id: 'note', type: 'content.text', text: '初稿' }]
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  document.cards.push({ id: 'active', type: 'model.video', model_id: 'story-video-model',
    prompt: { segments: [{ kind: 'text', id: 'day', text: 'active' }] },
    config: { seconds: 8, resolution: '720p', ratio: '16:9' } })
  await send(path, { document, request_id: crypto.randomUUID(), expected_revision: 0 }, 'PUT')
  const start = async card_id => {
    const preview = await send(endpoint('/precheck'), { card_id })
    assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
    return run_id
  }
  const wait = async (run, state) => {
    let node
    for (let i = 0; i < 100; i++) {
      node = (await send(endpoint('/runtime'))).runs.find(item => item.id === run)?.nodes[0]
      if (node && [node.status, node.stage].includes(state)) return node
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.fail(JSON.stringify([state, node?.status, node?.stage, node?.error_message]))
  }
  const url = origin + '/projects/canvas-project/chapters/retained/canvases/' + id
  const button = (tab, name) => tab.getByRole('button', { name, exact: true })
  const open = async tab => {
    await tab.goto(url)
    await button(tab, '画布成果').click()
    await button(tab, '镜头选片').click()
    await button(tab, '选用 blue · 外部成果').waitFor()
  }
  const remote = await device()
  await Promise.all([open(page), open(remote)])
  const choose = async (tab, color, status) => {
    const response = tab.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(id))
    await button(tab, '选用 ' + color + ' · 外部成果').click()
    assert.equal((await response).status(), status)
  }
  await choose(page, 'red', 200)
  await choose(remote, 'blue', 409)
  const dialog = remote.getByRole('dialog', { name: '核对画布内容' })
  const compare = async () => {
    await dialog.waitFor()
    for (const [name, file] of [['本地内容', files[1]], ['服务器内容', files[0]]]) {
      const text = await dialog.getByRole('region', { name }).innerText()
      assert.ok(text.includes(file.card_id + ' · ' + file.file_id.slice(0, 8)), text)
    }
  }
  await compare()
  remote.once('dialog', prompt => prompt.accept())
  await remote.reload()
  await button(remote, '恢复本地内容').click()
  await compare()
  const observer = await device()
  const read = storyboardRequests(observer, controls).send
  const verify = async () => {
    const shot = (await read(path)).document.cards.find(card => card.id === 'door')
    assert.equal(shot.production_positions[0].selection.file_id, files[0].file_id)
    for (const file of files) {
      const uses = (await read(studio + '/files/' + file.file_id)).canvas_locations
      assert.equal(uses.some(use => use.card_id === 'door'), file === files[0])
    }
  }
  await verify()
  await page.reload()
  await openCanvasCard(page, 'note')
  const contenders = await Promise.all([1, 2].map(async () => {
    const tab = await page.context().newPage()
    await tab.goto(url)
    await tab.getByText('此画布当前只读', { exact: true }).waitFor()
    return tab
  }))
  const original = await send(endpoint('/precheck'), { card_id: 'active' })
  assert.ok(original.preview_token)
  await send(controls, { media_hold: true })
  const run = await start('active')
  await wait(run, 'running')
  const committed = Promise.withResolvers()
  const put = page.waitForRequest(req => req.method() === 'PUT' && req.url().includes(id))
  const late = Promise.withResolvers()
  const writes = []
  page.on('request', req => {
    if (req.method() === 'PUT' || req.url().includes('/runs?')) writes.push(req.url())
  })
  await page.route('**/generation-canvases/' + id + '?*', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    const response = await route.fetch()
    committed.resolve(response.ok())
    await late.promise
    await route.fulfill({ response })
  })
  const input = tab => tab.getByRole('textbox', { name: '文本内容', exact: true })
  await input(page).fill('接管前保存')
  await put
  assert.ok(await committed.promise)
  await input(page).fill('尚未提交')
  // 第一窗的身份核实尚在途中，第二窗此时也请求接管。
  const gate = Promise.withResolvers()
  const checking = page.waitForRequest('**/users/me')
  await page.route('**/users/me', async route => {
    await gate.promise
    await route.continue()
  }, { times: 1 })
  const [winner, loser] = contenders
  await button(winner, '取得编辑权').click()
  await checking
  await button(loser, '取得编辑权').click()
  await loser.getByText(/交接未完成/).waitFor()
  gate.resolve()
  await page.getByText('此画布当前只读', { exact: true }).waitFor()
  await button(winner, '恢复本地内容').click()
  await winner.getByRole('dialog', { name: '核对画布内容' }).waitFor({ state: 'hidden' })
  await openCanvasCard(winner, 'note')
  assert.equal(await input(winner).inputValue(), '尚未提交')
  assert.equal(await input(page).inputValue(), '尚未提交')
  assert.ok(await button(loser, '保存画布').isDisabled())
  assert.ok(await button(page, '保存画布').isDisabled())
  assert.equal((await read(endpoint('/runtime'))).runs.find(r => r.id === run).nodes[0].status, 'running')
  await send(controls, { media_hold: false })
  await wait(run, 'succeeded')
  const saved = winner.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(id))
  await input(winner).fill('新窗口续写')
  late.resolve()
  assert.equal((await saved).status(), 200)
  await page.waitForTimeout(1200)
  assert.equal(writes.length, 1)
  assert.equal((await read(path)).document.cards.find(card => card.id === 'note').text, '新窗口续写')
  assert.equal((await read(endpoint('/runtime'))).runs.length, 1)
  await verify()
  await compare()
  const updated = await read(path)
  updated.document.cards.find(card => card.id === 'active').prompt.segments[0].text = '新决定'
  await read(path, { request_id: crypto.randomUUID(), expected_revision: updated.revision, document: updated.document }, 'PUT')
  const resubmit = async () => (await page.request.post(endpoint('/runs'), {
    data: { request_id: crypto.randomUUID(), preview_token: original.preview_token },
  })).status()
  assert.equal(await resubmit(), 409)
  await send(controls, { subject: ['default', 'admin'], read_only: true })
  assert.equal(await resubmit(), 403)
  assert.equal((await read(endpoint('/runtime'))).runs.length, 1)
  console.log(id, run)
} finally {
  await cleanup()
  await rm(dir, { recursive: true, force: true })
}
