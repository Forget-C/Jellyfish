import assert from 'node:assert/strict'

export async function reviewMedia({ page, b, read, made, runtime, tasks }) {
  const button = name => page.getByRole('button', { name, exact: true })
  const panel = page.getByRole('complementary', { name: '画布成果' })
  const preview = panel.getByRole('region', { name: '媒体预览' })
  const files = async () => (await read(b('/files'))).items
  const filter = async value => {
    await panel.getByRole('combobox', { name: '媒体类型' }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(value, { exact: true }).click()
  }
  const play = async locator => {
    const element = await locator.elementHandle({ timeout: 5000 })
    await element.evaluate(el => el.play())
    const playback = await element.evaluate(async el => {
      // 无时长头的变码率 MP3 用解码后的采样长度核实，播放器初始估值可能不准。
      const decoded = el.tagName === 'AUDIO'
        ? await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await (await fetch(el.currentSrc)).arrayBuffer())
        : undefined
      return { playing: !el.paused, duration: decoded?.duration ?? el.duration, estimate: el.duration }
    })
    console.log('播放', playback)
    assert.ok(playback.playing && playback.duration >= 7.9)
    return element
  }
  await button('画布成果').click()
  await filter('视频')
  const video = (await files()).find(file => file.file_id === made.file_id)
  await button('预览 ' + video.name).click()
  await preview.getByText(new RegExp(runtime.runs[0].production.position_id + '.*当前输出')).waitFor({ timeout: 5000 })
  await preview.getByRole('button', { name: '提取首帧', exact: true }).click()
  const waitFile = async type => {
    for (let i = 0; i < 80; i++) {
      const file = (await files()).find(item => item.media_type === type)
      if (file) return file
      await page.waitForTimeout(150)
    }
    assert.fail(type)
  }
  const image = await waitFile('image')
  await preview.getByRole('button', { name: '提取音轨', exact: true }).click()
  const audio = await waitFile('audio')
  console.log('视频、首帧与音轨', made.file_id, image.file_id, audio.file_id)
  const before = await read(b())
  const preparedTasks = await read(tasks)
  const oldVideo = await play(preview.locator('video'))
  await button('返回画布文件').click()
  await filter('音频')
  assert.ok(await oldVideo.evaluate(el => el.paused))
  await button('预览 ' + audio.name).click()
  await preview.getByRole('link', { name: '来源视频 · ' + made.file_id }).waitFor()
  const oldAudio = await play(preview.locator('audio'))
  await button('返回画布文件').click()
  await filter('图片')
  assert.ok(await oldAudio.evaluate(el => el.paused))
  await button('预览 ' + image.name).click()
  await preview.locator('img').first().evaluate(el => el.decode())
  await preview.getByRole('link', { name: '来源视频 · ' + made.file_id }).waitFor()
  await button('返回画布文件').click()
  await button('镜头选片').click()
  await button('试看 · ' + made.file_id.slice(0, 8)).click()
  await panel.getByText('原输入与依据', { exact: true }).click()
  const basis = panel.locator('details').filter({ hasText: '暂无匹配报告' })
  await basis.waitFor()
  assert.ok((await basis.innerText()).includes(made.run_id))
  await button('设计预览').click()
  const design = panel.getByRole('region', { name: '设计预览' })
  const summary = await design.innerText()
  console.log('设计', summary)
  assert.match(summary, /设计对白：请进/)
  assert.match(summary, /第 1 场 · 镜号 1/)
  await button('当前场次').click({ timeout: 5000 })
  assert.equal(await design.locator('article').count(), 1)
  assert.deepEqual(summary.split('\n').filter(line => line.startsWith('视频片段')).map(line => line.split(' · ').at(-1)),
    ['有成果未选片', '未选片'])
  assert.equal(await design.locator('audio, video').count(), 0)
  await button('正式连播').click()
  const player = design.getByRole('region', { name: '实际成果' })
  await button('临时跳过').waitFor()
  assert.equal(await player.locator('audio, video').count(), 0)
  await player.getByRole('button', { name: new RegExp('试看.*' + made.file_id.slice(0, 8)) }).click()
  const trial = await play(player.locator('video'))
  assert.ok(await trial.evaluate((el, id) => el.currentSrc.includes(id), made.file_id))
  await button('返回已选').click()
  await button('临时跳过').click()
  assert.ok(await trial.evaluate(el => el.paused))
  assert.match(await player.innerText(), /未选片/)
  assert.equal(await player.locator('audio, video').count(), 0)
  await page.reload()
  await button('画布成果').click()
  await button('设计预览').click()
  assert.equal(await design.innerText(), summary)
  assert.deepEqual(await read(tasks), preparedTasks)
  assert.deepEqual((await read(b())).document, before.document)
  assert.deepEqual((await read(b('/runtime'))).runs, runtime.runs)
}
