import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url)))
const body = '北向南递表。保持门框构图，第三声落下再转身。'.repeat(18) + '走廊末尾'

async function prepare({ compact, api, send, read, save, b, front, fixed }) {
  const draft = await read(b())
  const { cards, edges, input_order, display_titles } = draft.document
  await send(api + '/api/v1/llm/models', {
    id: 'pair-model', name: 'viduq2-pro', category: 'video', provider_id: 'story-video-provider',
    capability_profile: { video_modes: { subject_reference: { supported: true, ratios: ['16:9'],
      reference_kinds: ['image'], max_references: 2, duration_by_resolution: { '720p': [8] } } } },
  })
  const sources = [cards.find(c => c.file_id === fixed), cards.find(c => c.type === 'model.image')]
  if (compact) for (const source of sources) display_titles['card:' + source.id] = '走廊同名图'
  const input_bindings = sources.map(({ id }, index) => ({
    id: 'ref-' + index, input_port: 'subject_image', subject_name: ['北', '南'][index],
    source: { card_id: id, canvas_id: draft.id, port_id: 'image', position: 0 },
  }))
  input_order.pair = { subject_image: input_bindings.map(binding => binding.id) }
  for (const binding of input_bindings) edges.push({ id: binding.id, source_card: binding.source.card_id,
    source_port: 'image', target_card: 'pair', target_port: 'subject_image' })
  cards.push({ id: 'pair', type: 'model.video', model_id: 'pair-model', input_bindings,
    config: cards.find(c => c.id === front).config, prompt: { segments: [{ kind: 'text', id: 'text', text: body }] } },
  { id: 'missing', type: 'model.image', prompt: { segments: [] } },
  { id: 'extra', type: 'direction.shot', name: '补镜', production_positions: [
    { position_id: 'test', purpose: 'segment' }, { position_id: 'gap', purpose: 'key_frame' },
  ], productions: [{ position_id: 'test', role: 'segment', model_card_id: 'pair' },
    { position_id: 'gap', role: 'image', model_card_id: 'missing' }] })
  display_titles['card:pair'] = compact ? '南北' + '走廊窗口转身长标题'.repeat(6) + '末尾' : '南北'
  display_titles['card:missing'] = '缺项'
  await save(b, draft)
}

// 先复建 72 的公开交付和实际制作，再仅为切镜和受阻反例补充第二镜。
export async function matrix(context, sizes = [[1440, 900], [1024, 440], [1920, 1080], [1366, 768], [1024, 768]]) {
  const { compact, controls, send } = context
  await prepare(context)
  const { page, list, receipt, read, b, versions, fixed, picks } = context
  const saved = await read(b())
  const still = saved.document.cards.find(c => c.type === 'model.image')
  if (compact) {
    const pair = saved.document.cards.find(card => card.id === 'pair')
    assert.deepEqual(pair.input_bindings.map(binding => saved.document.display_titles['card:' + binding.source.card_id]),
      ['走廊同名图', '走廊同名图'])
  }
  const image = (await read(b('/runtime'))).current_outputs[still.id][0].file_id
  page.setDefaultTimeout(12000)
  for (const [width, height] of sizes) for (const theme of ['mist', 'solid']) for (const language of ['zh-CN', 'en-US']) {
    console.log('start', width, height, theme, language)
    await page.setViewportSize({ width, height })
    await page.evaluate(({ theme, language }) => {
      localStorage.setItem('jellyfish_appearance', theme)
      localStorage.setItem('jellyfish_canvas_appearance', theme)
      localStorage.setItem('jellyfish_language', language)
    }, { theme, language })
    const en = language === 'en-US'
    const t = name => en ? english[name] ?? name : name
    const button = name => page.getByRole('button', { name: t(name), exact: true })
    const activate = target => compact ? target.tap() : target.click()
    const click = name => activate(button(name))
    const reopen = async () => {
      await page.goto(list)
      await page.locator('a.chapter-canvas-open[href$="/canvases/' + receipt.canvas_id + '"]').click()
      await button('生成控制').waitFor()
      assert.equal(await page.locator('html').getAttribute('lang'), language)
      assert.equal(await page.locator('.canvas-workbench').first().evaluate(el =>
        getComputedStyle(el).getPropertyValue('--wb-background-image').includes('gradient')), theme === 'mist')
    }
    await reopen()
    await click('生成控制')
    const panel = page.locator('.generation-control')
    await page.getByLabel(t('筛选生成卡')).selectOption({ label: t('全部') })
    const expandShot = async name => {
      const shotButton = panel.getByRole('button', { name, exact: true })
      if (await shotButton.getAttribute('aria-expanded') === 'false') await shotButton.click()
    }
    await expandShot(context.shot.name)
    const rear = panel.locator('article').filter({ hasText: versions[2].file_id }).filter({ hasText: 'viduq3-turbo' })
    await rear.getByText(/7\.000/).waitFor()
    await rear.getByRole('checkbox').check()
    await expandShot('补镜')
    if (compact) await panel.getByText(/南北.*长标题末尾/).first().waitFor()
    for (const name of ['南北', '缺项']) await panel.locator('article').filter({ hasText: name }).getByRole('checkbox').check()
    await page.getByLabel(t('筛选生成卡')).selectOption({ label: t('图片') })
    await panel.getByText(en ? '3 selected, 2 outside the filter' : '已选 3 张，筛选外 2 张').waitFor()
    await click('核对本次生成')
    await panel.getByText(t('费用未知'), { exact: true }).waitFor()
    const summary = (await panel.innerText()).split('\n')
    assert.ok(summary[0].includes(en ? '3 cards · 2 models · 3 runs · 1 images · 2 videos · 13 seconds'
      : '3 张卡 · 2 个模型 · 3 次 · 1 张图片 · 2 个视频 · 13 秒'), summary[0])
    assert.ok(summary[1].includes(en ? '2 cards · 2 models · 2 runs · 0 images · 2 videos · 13 seconds'
      : '2 张卡 · 2 个模型 · 2 次 · 0 张图片 · 2 个视频 · 13 秒'), summary[1])
    for (const row of await panel.locator(':scope > section > details > summary').all()) await row.click()
    const blocked = panel.getByText(t('请选择模型'), { exact: true })
    await blocked.scrollIntoViewIfNeeded()
    assert.ok(await panel.evaluate(el => el.scrollTop > 0))
    assert.ok(await panel.getByText(t('请提供非空文本输入'), { exact: true }).isVisible())
    const expand = t('展开{{label}}').replace('{{label}}', t('实际提交文本'))
    await click(expand)
    assert.equal(await panel.locator('.canvas-text-preview p').filter({ hasText: '走廊末尾' }).innerText(), body)
    const groups = panel.locator('.generation-run-preview-input h4').filter({ hasText: / · [北南]$/ })
    assert.deepEqual((await groups.allTextContents()).map(label => label.slice(-1)), ['北', '南'])
    for (const [index, id] of [fixed, fixed, image].entries()) {
      const media = panel.locator('.generation-run-preview-media').nth(index)
      await media.locator('summary').click()
      const previews = media.locator('img[src*="' + id + '"]')
      await previews.nth(1).waitFor()
      await previews.nth(1).scrollIntoViewIfNeeded()
      await previews.nth(1).evaluate(img => img.decode())
    }
    const bottom = panel.getByRole('button', { name: t('定位原卡'), exact: true }).last()
    await bottom.click({ trial: true })
    const scroll = await panel.evaluate(el => [el.scrollTop, el.clientHeight, el.scrollHeight])
    assert.ok(scroll[0] > 0 && scroll[0] + scroll[1] >= scroll[2] - 40, JSON.stringify(scroll))
    await button('确认生成就绪项').click({ trial: true })
    assert.ok(await panel.evaluate(el => el.scrollTop) < scroll[0])
    if (width === 1440 && !en && theme === 'mist') console.log('1440 中文微渐变滚动', scroll)
    await click('取消核对')
    await page.reload()
    await click('画布成果')
    await click('设计预览')
    await click('全画布')
    await click('正式连播')
    const player = page.getByRole('region', { name: t('实际成果') })
    const show = pick => player.locator('video[src*="' + pick.file_id + '"]').waitFor()
    await player.locator('strong').filter({ hasText: t('未选片') }).waitFor()
    await click('下一段')
    await show(picks[0])
    if (compact) {
      const video = player.locator('video')
      await click('继续连播')
      await page.waitForFunction(() => document.querySelector('.shot-playback video')?.currentTime > 0)
      await click('暂停连播')
      assert.ok(await video.evaluate(el => el.paused))
      await click('全屏')
      await click('退出全屏')
      await page.waitForFunction(() => !document.fullscreenElement)
      assert.ok(await player.evaluate(el => document.activeElement === el))
      await show(picks[0])
    }
    await click('下一段')
    await show(picks[1])
    if (width === 768) await player.press('Shift+ArrowRight')
    else await click('下一镜')
    await player.locator('strong').filter({ hasText: '补镜' }).waitFor()
    if (width === 768) await player.press('Shift+ArrowLeft')
    else await click('上一镜')
    await click('下一段')
    await show(picks[0])
    const trial = button(t('试看') + ' · ' + versions[4].file_id.slice(0, 8))
    if (compact) await trial.scrollIntoViewIfNeeded()
    await activate(trial)
    if (compact) await trial.and(player.locator('[aria-pressed="true"]')).waitFor()
    await show(versions[4])
    await click('返回已选')
    await show(picks[0])
    await page.reload()
    await openCanvasCard(page, 'current')
    if (width === 768) {
      await page.getByRole('tab', { name: t('验收要求') }).click()
      const text = page.getByRole('textbox', { name: t('要求内容 {{index}}').replace('{{index}}', 1), exact: true })
      await text.press('Shift+ArrowRight')
      assert.ok(await text.evaluate(el => document.activeElement === el))
    }
    await page.getByRole('tab', { name: t('检查记录') }).click()
    const report = page.getByRole('region', { name: t('检查报告') })
    await report.getByText(/转身提示/).first().waitFor()
    if (width === 375) {
      const limit = report.getByText(t('此结论仅适用于固定历史产物')).first()
      await limit.scrollIntoViewIfNeeded()
      assert.ok(await limit.isVisible())
    }
    await page.reload()
    await click('画布成果')
    await click('原件交接')
    await click('核对原件')
    await button('下载原件').first().waitFor()
    assert.equal(await button('下载原件').count(), 2)
    for (const [index, pick] of picks.entries()) {
      const [file] = await Promise.all([page.waitForEvent('download'), button('下载原件').nth(index).click()])
      assert.deepEqual(await readFile(await file.path()), context.originals.get(pick.file_id))
    }
    if (width === 375) {
      await page.route(url => url.pathname.includes('/files/export/'), async route => {
        await send(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
        const denied = await route.fetch()
        await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
        assert.equal(denied.status(), 403)
        await route.fulfill({ response: denied })
      }, { times: 1 })
      await button('下载原件').first().tap()
      await page.getByText(t('无权下载，请恢复权限后返回选择并重新核对。')).waitFor()
    }
    await reopen()
    assert.deepEqual(await read(b()), saved)
    console.log('done', width, height, theme, language)
  }
}
