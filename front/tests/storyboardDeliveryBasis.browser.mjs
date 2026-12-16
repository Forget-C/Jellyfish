import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-delivery-basis-', port: 4961, apiPort: 8961,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ reducedMotion: 'reduce', hasTouch: true, viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)

  const first = '甲组。 镜03 时长 13 秒，固定机位。🌙雨落。\n镜01 门开。'
  const second = '场02 风停。'
  const note = '场记：杯仍在手'
  const raw_text = [first, second, note].join('\n')
  const source_classifications = ['甲组。', '镜03', '镜01', '场02', note].map((excerpt, i) => {
    const start = Array.from(raw_text.slice(0, raw_text.indexOf(excerpt))).length
    return { id: 'label' + i, start, end: start + excerpt.length, excerpt, ...(excerpt === note
      ? { category: '连续性说明' }
      : { category: '剧本结构', marker: excerpt.startsWith('镜') ? '镜号' : '场号' }) }
  })
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'original', project_id: 'canvas-project', title: '雨夜', index: 1, raw_text, source_classifications },
  })
  assert.ok(response.ok(), await response.text())

  const path = studio + '/chapters/original/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const end = Array.from(first).length
  await send(path + query, { stage: 'configure', name: '开场方案', revision: 0,
    source_version: createHash('sha256').update(raw_text).digest('hex'),
    scenes: [{ id: 'rain', title: '开场', selected: true, shooting_strategy: 'original', span: { start: 0, end } },
      { id: 'wind', title: '风停', selected: false, span: { start: end + 1, end: end + 1 + second.length } }],
  }, 'PUT')
  await send(controls, { group_shots: { [first]: [
    { id: 'rain', excerpt: '镜03 时长 13 秒，固定机位。🌙雨落。', estimated_seconds: 5,
      beat: { state: 'proposal', text: '雨声渐强' } },
    { id: 'door', excerpt: '镜01 门开。', estimated_seconds: 3 },
  ] } })

  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.getByRole('button', { name: /^开场方案/ }).click()
  await page.getByRole('button', { name: '生成本场分镜', exact: true }).click()
  await page.getByRole('button', { name: '创建画布', exact: true }).click()
  await page.waitForURL('**/canvases/*')
  const id = page.url().split('/').pop()
  const { document } = await send(studio + '/generation-canvases/' + id + query)
  const fixed = document.fixed_source
  assert.deepEqual(fixed.source_classifications.map(row => row.excerpt), source_classifications.map(row => row.excerpt))
  const scene = fixed.delivery.scenes[0]
  assert.equal(scene.task_id, document.storyboard.scenes[0].task_id)
  assert.deepEqual(scene.shots.map(shot => shot.original), ['镜03 时长 13 秒，固定机位。🌙雨落。', '镜01 门开。'])
  assert.deepEqual(scene.shots.map(shot => shot.card_id), document.storyboard.shots.map(shot => shot.card_id))
  assert.deepEqual(scene.shots[0].segments, document.storyboard.shots[0].segments)
  assert.equal(scene.shots[0].estimated_seconds, 13)
  assert.equal(fixed.delivery.scenes[1].task_id, null)
  await send(studio + '/chapters/original', { raw_text: '新章正文' }, 'PATCH')
  await page.reload()
  await page.locator('[data-card-id="' + fixed.card_id + '"]').press('Enter')
  await page.getByText('固定原文依据', { exact: true }).click()
  assert.equal(await page.getByLabel('创作依据正文').inputValue(), raw_text)
  await page.getByRole('button', { name: '比较最新依据' }).click()
  await page.getByText('正文已变化', { exact: true }).waitFor()
  await page.getByText('新章正文', { exact: true }).waitFor()
  assert.deepEqual((await send(studio + '/generation-canvases/' + id + query)).document, document)
  await page.getByText('开场 · 沿用原稿', { exact: true }).click({ timeout: 3000 })
  await page.getByText('原稿 · 镜03 时长 13 秒，固定机位。🌙雨落。', { exact: true }).waitFor()
  await page.getByText('风停 · 未生成', { exact: true }).waitFor()
  await page.getByRole('button', { name: '镜头 1 · 13 秒', exact: true }).click()
  await page.locator('[data-card-details="' + scene.shots[0].card_id + '"]').waitFor()
  const sizes = [[683, 384], [375, 768], [768, 800], [767, 800], [1920, 1080], [1440, 900], [1366, 768], [1024, 768], [1024, 440], [390, 844]]
  for (const locale of ['en-US', 'zh-CN']) for (const theme of ['solid', 'mist']) {
    const en = locale === 'en-US'
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    for (const [width, height] of sizes) {
      const key = [locale, theme, width, height].join('-')
      console.log(key)
      await page.setViewportSize({ width, height })
      await page.reload()
      await page.locator('[data-card-id="' + fixed.card_id + '"]').press('Enter')
      await page.getByText(en ? 'Saved source evidence' : '固定原文依据', { exact: true }).tap()
      await page.getByRole('button', { name: en ? 'Compare with latest chapter' : '比较最新依据' }).tap()
      await page.getByText(en ? 'Source text changed' : '正文已变化', { exact: true }).waitFor()
      await page.getByText('新章正文', { exact: true }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: output + '/' + key + '-delivery.jpg', quality: 78, animations: 'disabled' })
    }
  }
  assert.deepEqual((await send(studio + '/generation-canvases/' + id + query)).document, document)
  // 旧版公开读取结果缺少交付快照。仍保留已有来源索引，不从新章推断原稿。
  await page.route('**/generation-canvases/' + id + '?*', async route => {
    const response = await route.fetch()
    const json = await response.json()
    delete json.data.document.fixed_source.delivery
    await route.fulfill({ response, json })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.locator('[data-card-id="' + fixed.card_id + '"]').press('Enter')
  await page.getByText('固定原文依据', { exact: true }).click()
  await page.getByText('此画布未保存交付时的理解和原稿对应。').waitFor({ timeout: 3000 })
  await page.getByRole('button', { name: '比较最新依据' }).click()
  await page.getByText('历史未留存理解，无法比较。').waitFor()
  await page.getByText('新章正文', { exact: true }).waitFor()
  assert.equal(await page.getByText('开场 · 沿用原稿').count(), 0)
} finally {
  await cleanup()
}
