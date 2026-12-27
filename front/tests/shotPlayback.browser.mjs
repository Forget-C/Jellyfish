import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-playback-', port: 29371, apiPort: 28371, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: 'red.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(uploaded.ok(), await uploaded.text())
  const file_id = (await uploaded.json()).data.id
  const segment = async (color, frequency) => {
    const bytes = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=20:d=1.6',
      '-f', 'lavfi', '-i', 'sine=frequency=' + frequency + ':duration=1.6', '-c:v', 'libx264', '-bf', '0',
      '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: color + '.mp4', mimeType: 'video/mp4', buffer: bytes },
    } })
    assert.ok(upload.ok(), await upload.text())
    const file = (await upload.json()).data.id
    document.cards.push({ id: color, type: 'content.video', file_id: file })
    return { position_id: color + '-pos', purpose: 'segment', use_seconds: 1, external_sources: [{ card_id: color, file_id: file }] }
  }
  const first = await segment('blue', 440)
  const variant = await segment('magenta', 550)
  first.external_sources.push(...variant.external_sources)
  const second = await segment('lime', 880)
  const later = await segment('yellow', 660)
  document.cards.push({ id: 'sun', type: 'model.image', model_id: 'story-image-model',
    prompt: { segments: [{ kind: 'text', id: 'day', text: 'sun' }] },
    config: { count: 1, target_ratio: '1:1', resolution_profile: 'standard' } })
  document.cards.push({ id: 'red', type: 'content.image', file_id },
    { id: 'door', type: 'direction.shot', name: '开门', estimated_duration: { text: '1 秒' }, production_positions: [first, second],
      productions: [{ model_card_id: 'sun', position_id: 'photo', role: 'image' }],
      alternatives: [{ alternative_id: 'still', replaces: 'whole', production_positions: [
        { position_id: 'photo', purpose: 'key_frame', external_sources: [{ card_id: 'red', file_id }] },
      ] }] },
    { id: 'wait', type: 'direction.shot', name: '静待', production_positions: [{ position_id: 'missing', purpose: 'segment' }, later] },
    { id: 'finish', type: 'direction.shot', name: '离开', production_positions: [{ ...later, position_id: 'only' }] })
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布成果').click()
  await button('镜头选片').click()
  const saved = () => page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  for (const color of ['blue', 'lime', 'red', 'yellow']) {
    await button('选用 ' + color + ' · 外部成果').first().click()
    await saved()
  }
  const before = await send(path)
  const verify = async (video, channel, frequency) => {
    const result = await video.evaluate(async el => {
      const audio = new AudioContext()
      const analyser = audio.createAnalyser()
      audio.createMediaElementSource(el).connect(analyser).connect(audio.destination)
      await audio.resume()
      await new Promise(resolve => setTimeout(resolve, 300))
      const spectrum = new Float32Array(analyser.frequencyBinCount)
      analyser.getFloatFrequencyData(spectrum)
      const tone = spectrum.indexOf(Math.max(...spectrum)) * audio.sampleRate / analyser.fftSize
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(el, 0, 0)
      return { pixel: [...ctx.getImageData(0, 0, 1, 1).data], duration: el.duration, tone, muted: el.muted }
    })
    assert.ok(result.pixel[channel] > 220 && result.duration > 1.5 && Math.abs(result.tone - frequency) < 30 && !result.muted, JSON.stringify(result))
  }
  const [blue, magenta] = first.external_sources.map(item => item.file_id.slice(0, 8))
  await button('试看 · ' + blue).click()
  await button('对比 · ' + magenta).click()
  const players = page.getByRole('complementary', { name: '画布成果' }).locator('video[data-preview-file-id]')
  assert.deepEqual(await players.evaluateAll(videos => videos.map(el => el.dataset.previewFileId)),
    first.external_sources.map(item => item.file_id))
  for (const [index, channel, frequency] of [[0, 2, 440], [1, 0, 550]]) {
    const video = players.nth(index)
    await video.evaluate(el => el.play())
    await verify(video, channel, frequency)
    assert.ok(await players.nth(1 - index).evaluate(el => el.paused),
      JSON.stringify(await players.evaluateAll(videos => videos.map(el => [el.currentTime, el.paused, el.src]))))
    assert.ok(await video.evaluate(el => el.currentTime > 0))
  }
  await button('结束试看').click()
  assert.equal((await send(path)).revision, before.revision)
  const start = async () => {
    await button('设计预览').click()
    await button('全画布').click()
    await button('正式连播').click({ timeout: 4000 })
  }
  await start()
  const player = page.getByRole('region', { name: '实际成果' })
  const gap = () => player.getByText(/静待.*未选片/).waitFor({ timeout: 5000 })
  for (const [name, channel, frequency] of [['blue', 2, 440], ['lime', 1, 880]]) {
    await player.getByText(new RegExp(name)).waitFor()
    const video = player.locator('video')
    await verify(video, channel, frequency)
    await video.evaluate(el => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Missing video end')), 4000)
      el.addEventListener('ended', () => { clearTimeout(timer); resolve(true) }, { once: true })
    }))
  }
  await gap()
  const navigate = name => player.getByRole('button', { name, exact: true }).click({ timeout: 3000 })
  const expectVideo = async (name, paused) => {
    await player.locator('strong').filter({ hasText: name }).waitFor({ timeout: 3000 })
    await page.waitForFunction(paused => {
      const video = document.querySelector('[aria-label="实际成果"] video')
      return video?.readyState >= 2 && video.paused === paused
    }, paused, { timeout: 3000 })
  }
  await navigate('上一镜')
  await expectVideo('blue', true)
  await navigate('放大预览')
  await player.press('Space')
  await expectVideo('blue', false)
  const previous = await player.locator('video').elementHandle()
  await player.press('Shift+ArrowRight')
  await gap()
  const released = async handle => {
    await page.waitForFunction(video => video.paused && !video.hasAttribute('src') &&
      video.networkState === HTMLMediaElement.NETWORK_EMPTY && !video.srcObject, handle, { timeout: 2000 })
  }
  await released(previous)
  await player.press('Shift+ArrowLeft')
  await expectVideo('blue', true)
  await page.setViewportSize({ width: 390, height: 720 })
  const tap = name => player.getByRole('button', { name, exact: true }).tap({ timeout: 3000 })
  await tap('全屏')
  await page.waitForFunction(() => !!document.fullscreenElement)
  await tap('继续连播')
  await expectVideo('blue', false)
  await tap('暂停连播')
  await tap('下一段')
  await expectVideo('lime', true)
  await tap('下一镜')
  await gap()
  await tap('上一镜')
  await tap('试看 · ' + magenta)
  await expectVideo('magenta', true)
  await tap('返回已选')
  await expectVideo('blue', true)
  await tap('退出全屏')
  await page.waitForFunction(() => !document.fullscreenElement)
  await tap('收起预览')
  await page.setViewportSize({ width: 1440, height: 900 })
  await navigate('下一段')
  await expectVideo('lime', true)
  await navigate('下一镜')
  await gap()
  await navigate('临时跳过')
  await expectVideo('yellow', false)
  await navigate('上一镜')
  await expectVideo('blue', false)
  await navigate('下一镜')
  await gap()
  await navigate('上一镜')
  await navigate('试看 · ' + magenta)
  await expectVideo('magenta', true)
  await navigate('返回已选')
  await expectVideo('blue', true)
  await navigate('试看 · ' + magenta)
  await navigate('下一镜')
  await navigate('上一镜')
  await expectVideo('blue', true)
  await player.getByRole('button', { name: /试看.*备选 1/ }).click()
  await player.locator(':scope > img').evaluate(img => img.decode())
  await navigate('返回已选')
  await expectVideo('blue', true)
  await navigate('临时后移一镜')
  await navigate('上一镜')
  await gap()
  await navigate('临时跳过')
  await expectVideo('yellow', false)
  await navigate('下一镜')
  await expectVideo('blue', false)
  await player.locator('video').evaluate(el => el.pause())
  await navigate('上一镜')
  await gap()
  await navigate('下一镜')
  await expectVideo('blue', true)
  const closing = await player.locator('video').elementHandle()
  await navigate('返回设计预览')
  await released(closing)
  await button('正式连播').click()
  await expectVideo('blue', false)
  await navigate('下一镜')
  await gap()
  assert.deepEqual((await send(path)).document, before.document)
  await button('指定镜头').click()
  await page.getByRole('checkbox', { name: '离开' }).check()
  await button('正式连播').click()
  await player.getByText(/离开.*未选片/).waitFor()
  assert.equal(await player.locator('video').count(), 0)
  await button('全画布').click()
  // 在实际原件请求发出前撤权，避免项目轮询先关闭整个画布。
  const url = '/files/' + first.external_sources[0].file_id + '/download?preview='
  await page.route(address => address.href.includes(url), async route => {
    await send(controls, { subject: ['default', 'artist'], denied_projects: [project] })
    await route.continue()
  }, { times: 1 })
  const denied = page.waitForResponse(response => response.url().includes(url), { timeout: 4000 })
  await button('正式连播').click()
  assert.equal((await denied).status(), 404)
  await player.getByText('选片原件读取失败').waitFor({ timeout: 4000 })
  assert.ok((await player.innerText()).includes('blue'))
  await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  assert.equal((await send(path)).revision, before.revision)
  await button('设计预览').click()
  await button('切换为备选 1').click()
  await button('确认切换').click()
  await saved()
  await start()
  await player.locator(':scope > img').evaluate(img => img.decode())
  const displayed = Date.now()
  await gap()
  assert.ok(Date.now() - displayed > 800)
  await button('设计预览').click()
  await button('镜头选片').click()
  await button('画布成果').click()
  await button('撤销操作').click()
  await saved()
  assert.deepEqual((await send(path)).document, before.document)
  await button('撤销操作').click()
  await saved()
  const undone = (await send(path)).document.cards.find(card => card.id === 'wait')
  assert.ok(!undone.production_positions[1].selection)
  const openCurrent = async () => {
    await button('画布成果').click()
    await button('设计预览').click()
    await button('正式连播').waitFor()
    assert.equal(await player.count(), 0)
    await button('正式连播').click()
  }
  await openCurrent()
  await expectVideo('blue', false)
  await navigate('暂停连播')
  await navigate('下一段')
  await expectVideo('lime', true)
  await page.reload()
  await openCurrent()
  assert.match(await player.locator('strong').innerText(), /lime/)
  assert.deepEqual((await send(path)).document.cards.find(card => card.id === 'wait'), undone)
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id: 'sun' })
  assert.ok(preview_token, JSON.stringify(diagnostics))
  await navigate('返回设计预览')
  await button('全画布').click()
  await button('正式连播').click()
  await expectVideo('blue', false)
  const original = await player.locator('video').elementHandle()
  const initial = await original.evaluate(el => {
    el.playbackRate = 0.25
    el.focus()
    return { time: el.currentTime, src: el.currentSrc }
  })
  const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
  let published
  for (let i = 0; i < 40; i++) {
    const runtime = await send(endpoint('/runtime'))
    published = runtime.current_outputs.sun?.[0]?.file_id
    if (published) {
      assert.equal(runtime.runs.find(run => run.id === run_id).nodes[0].outputs[0].file_id, published)
      break
    }
    await page.waitForTimeout(100)
  }
  assert.ok(published)
  await player.getByRole('button', { name: new RegExp('试看.*' + published.slice(0, 8)) }).waitFor({ timeout: 4000 })
  assert.ok(await original.evaluate((el, start) => el.isConnected && el === document.activeElement &&
    el.currentSrc === start.src && !el.paused && el.currentTime > start.time, initial))
  await navigate('暂停连播')
  const edit = await send(path)
  assert.equal(edit.document.cards.find(c => c.id === 'door').production_positions[0].selection.file_id, first.external_sources[0].file_id)
  const { cards } = edit.document
  cards.unshift(...cards.splice(cards.findIndex(c => c.id === 'wait'), 1))
  await send(path, { request_id: crypto.randomUUID(), expected_revision: edit.revision, document: edit.document }, 'PUT')
  await page.reload()
  await button('画布成果').click()
  await start()
  await gap()
  await navigate('下一镜')
  await expectVideo('blue', true)
  assert.deepEqual((await send(path)).document, edit.document)
  console.log('Official playback passed', id, published)
} finally { await cleanup() }
