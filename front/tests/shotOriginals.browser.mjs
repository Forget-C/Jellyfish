import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-originals-', port: 29374, apiPort: 28374, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const cards = []
  const originals = []
  for (const color of ['red', 'blue']) {
    const movie = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi',
      '-i', 'color=' + color + ':s=128x128:r=10:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', '-c:v', 'libx264', '-threads', '1',
      '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
    const video = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: color + '.mp4', mimeType: 'video/mp4', buffer: movie },
    } })
    assert.ok(video.ok(), await video.text())
    originals.push(movie)
    cards.push({ id: color, type: 'content.video', file_id: (await video.json()).data.id })
  }
  const segment = (position_id, card) => ({ position_id, purpose: 'segment', use_seconds: 2, handoff: '=下一镜', start: position_id + '入', end: position_id + '出',
    external_sources: [{ card_id: card.id, file_id: card.file_id }] })
  document.cards.push(...cards, { id: 'door', type: 'direction.shot', name: '开门', sound: { text: '你好,"雨声"' }, narrative_role: { text: '内部分析' },
    production_positions: ['A', 'B', 'C', 'D'].map(key => segment(key, cards[0])),
    alternatives: [{ alternative_id: 'night', replaces: ['B', 'C'], production_positions: [segment('E', cards[1])] }] })
  document.cards.push({ id: 'exit', type: 'direction.shot', name: '离开',
    production_positions: [{ ...segment('F', cards[0]), purpose: 'video' }] })
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  const open = async () => { await click('画布成果'); await click('镜头选片') }
  const saved = () => page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await open()
  await page.getByRole('button', { name: '选用 red · 外部成果' }).nth(1).click()
  await saved()
  await click('选用 blue · 外部成果')
  await saved()
  await page.getByRole('button', { name: '选用 red · 外部成果' }).first().click()
  await saved()
  await page.getByRole('button', { name: '选用 red · 外部成果' }).last().click()
  await saved()
  const before = await send(path)
  await click('原件交接')
  await click('原件交接')
  await page.getByRole('button', { name: '取消选片' }).first().waitFor({ timeout: 4000 })
  await click('原件交接')
  const panel = page.getByRole('region', { name: '原件交接' })
  const alt = panel.getByRole('checkbox', { name: /备选 1/ })
  assert.equal(await alt.isChecked(), false)
  await alt.check()
  await page.route(url => url.pathname === '/api/v1/studio/files/' + cards[1].file_id,
    route => route.fulfill({ status: 503, json: {} }), { times: 1 })
  await click('核对原件')
  const review = page.getByRole('region', { name: '核对原件' })
  await review.waitFor()
  assert.equal(await review.getByText('重复使用', { exact: true }).count(), 3)
  assert.equal(await review.getByText('缺项', { exact: true }).count(), 2)
  await review.getByText('暂时无法核对原件，请重试。').first().waitFor({ timeout: 4000 })
  await review.getByRole('button', { name: '重试', exact: true }).first().click()
  await review.getByText('暂时无法核对原件，请重试。').first().waitFor({ state: 'hidden' })
  const downloads = review.getByRole('button', { name: '下载原件' })
  assert.equal(await downloads.count(), 4)
  if (process.argv.includes('--narrow')) await page.setViewportSize({ width: 390, height: 844 })
  const names = new Set()
  for (const index of [0, 1, 2, 3]) {
    const pending = page.waitForEvent('download', { timeout: 8000 })
    await downloads.nth(index).click()
    const file = await pending
    names.add(file.suggestedFilename())
    assert.match(file.suggestedFilename(), index === 3 ? /^002-整镜视频-.*\.mp4$/ : /^001-.*视频片段.*\.mp4$/)
    await review.getByText(file.suggestedFilename()).waitFor({ timeout: 3000 })
    assert.deepEqual(readFileSync(await file.path()), originals[index === 2 ? 1 : 0])
  }
  assert.equal(names.size, 4)
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  await click('附制作说明')
  await review.getByRole('textbox', { name: '后期备注' }).first().fill('淡出')
  const pendingCsv = page.waitForEvent('download', { timeout: 8000 })
  await click('下载制作说明 CSV')
  const csv = readFileSync(await (await pendingCsv).path(), 'utf8')
  const lines = csv.trim().split('\r\n')
  assert.equal(lines.length, 7)
  assert.ok(!csv.includes('月下雨停') && !csv.includes('内部分析'))
  assert.ok(lines[1].includes('"你好,""雨声"""') && lines[1].includes("'=下一镜") && lines[1].includes('淡出'))
  for (const name of names) {
    const matches = lines.filter(line => line.includes(name))
    assert.equal(matches.length, 1)
    assert.match(matches[0], /"2","1(?:\.\d+)?"/)
  }
  assert.equal(lines.slice(1).filter(line => line.includes('缺项') && line.includes('"2",""')).length, 2)
  const unexpected = []
  page.on('download', file => unexpected.push(file.suggestedFilename()))
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  // Revoke at dispatch so a focus recheck cannot close the project before the click.
  const exportPath = new URL(path).pathname + '/files/export'
  await page.route(url => url.pathname === exportPath, async route => {
    await send(controls, { subject: ['default', 'artist'], denied_projects: [project] })
    await route.continue()
  }, { times: 1 })
  const [denied] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === exportPath && response.request().method() === 'POST'),
    downloads.nth(2).click({ timeout: 6000 }),
  ])
  assert.equal(denied.status(), 403)
  assert.deepEqual(denied.request().postDataJSON().file_ids, [cards[1].file_id])
  // A 403 also triggers the global project access recheck, which can close the entire canvas.
  await Promise.race([
    review.getByText('无权下载，请恢复权限后返回选择并重新核对。').first().waitFor({ timeout: 4000 }),
    panel.waitFor({ state: 'hidden', timeout: 4000 }),
  ])
  assert.ok(await panel.evaluateAll(nodes => nodes.every(node => !node.getClientRects().length ||
    node.innerText.includes('005-alt-') === false)))
  await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  assert.deepEqual((await send(path)).document, before.document)
  assert.deepEqual(unexpected, [])
  console.log('Shot originals passed', id, [...names])
} finally { await cleanup() }
