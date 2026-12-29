import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export async function pairedPlayback({ page, studio, b, read, save, shot, made, updates, ...extra }) {
  const canvas = await read(b())
  const { cards } = canvas.document
  const source = async (card_id, seconds = 3) => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + card_id + ':s=128x128:r=10:d=' + seconds,
      '-c:v', 'libx264', '-bf', '0', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', usage_kind: 'generation_upload', file: { name: card_id + '.mp4', mimeType: 'video/mp4', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    const file_id = (await response.json()).data.id
    cards.push({ id: card_id, type: 'content.video', file_id })
    return { card_id, file_id }
  }
  // 新成果与正式选片分别异步到达，试看需覆盖两次通知，避免自然切段。
  const trial = await source('magenta', updates ? 30 : 3)
  const rear = await source('lime')
  const next = await source('yellow')
  const selected = source => ({ external_sources: [source], selection: { ...source, modality: 'video' } })
  const positions = cards.find(c => c.id === shot.id).production_positions
  console.log('连播位置', positions.map(p => p.purpose), trial, rear, next)
  Object.assign(positions[0], { selection: made, external_sources: [trial] })
  Object.assign(positions[1], selected(rear))
  cards.push({ id: 'extra', type: 'direction.shot', name: '补镜', production_positions: [
    { position_id: 'head', purpose: 'segment', ...selected(next) },
    { position_id: 'gap', purpose: 'segment', external_sources: [trial] },
    { position_id: 'tail', purpose: 'segment', ...selected(rear) },
  ] })
  await save(b, canvas)
  const saved = await read(b())
  await page.reload()
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 7000 })
  await click('画布成果')
  await click('设计预览')
  await click('全画布')
  const player = page.getByRole('region', { name: '实际成果' })
  const video = player.locator('video')
  const previews = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.searchParams.has('preview')) previews.push(url.pathname)
  })
  const expectVideo = async ({ file_id }, paused, tab = page) => {
    await tab.waitForFunction(({ file_id, paused }) => {
      const el = document.querySelector('[aria-label="实际成果"] video')
      return el?.readyState >= 2 && el.currentSrc.includes(file_id) && el.paused === paused
    }, { file_id, paused }, { timeout: 6000 })
  }
  await click('正式连播')
  await expectVideo(made, false)
  await player.press('Space')
  await expectVideo(made, true)
  assert.ok(previews.length && previews.every(path => path.includes(made.file_id)), JSON.stringify(previews))
  const old = await video.elementHandle()
  await click('基础卡')
  const input = page.getByRole('searchbox', { name: '搜索卡片' })
  await input.fill('视频')
  await input.press('Shift+ArrowLeft')
  await input.press('Space')
  assert.equal(await input.inputValue(), '视 ')
  await expectVideo(made, true)
  await player.press('Shift+ArrowRight')
  await expectVideo(next, true)
  assert.ok(await old.evaluate(el => el.paused && !el.hasAttribute('src') && !el.isConnected))
  await click('下一段')
  await player.locator('strong').filter({ hasText: /补镜.*未选片/ }).waitFor()
  await player.press('Shift+ArrowLeft')
  await expectVideo(made, true)
  await click('试看 · ' + trial.file_id.slice(0, 8))
  await expectVideo(trial, true)
  if (updates) return (await import('./pairedUpdates.mjs')).pairedUpdates({ page, b, read, shot, made, trial, player, expectVideo, ...extra })
  await click('返回已选')
  await expectVideo(made, true)
  await click('下一段')
  await expectVideo(rear, true)
  await player.press('Space')
  await expectVideo(rear, false)
  await expectVideo(next, false)
  await player.locator('strong').filter({ hasText: /补镜.*未选片/ }).waitFor({ timeout: 6000 })
  assert.equal(await video.count(), 0)
  await click('临时跳过')
  await expectVideo(rear, false)
  await click('上一镜')
  await expectVideo(made, false)
  await page.reload()
  await click('画布成果')
  await click('设计预览')
  await click('全画布')
  // 仅中断当前播放器的原件请求，保留画布和存储中的真实文件。
  const requested = previews.length
  await page.route('**/files/' + made.file_id + '/download?preview=*', route => route.abort('failed'), { times: 1 })
  await click('正式连播')
  await player.getByText('选片原件读取失败').waitFor({ timeout: 6000 })
  assert.ok((await player.locator('strong').innerText()).includes(made.card_id))
  assert.equal(await video.count(), 0)
  assert.ok(previews.length > requested && previews.slice(requested).every(path => path.includes(made.file_id)))
  await click('临时跳过')
  await expectVideo(rear, false)
  await click('上一段')
  await expectVideo(made, false)
  assert.deepEqual(await read(b()), saved)
  console.log('连播重开', saved.revision, previews.length)
}
