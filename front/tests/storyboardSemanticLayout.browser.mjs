import { restoreDivision } from './restoreDivision.mjs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-division-preview-', port: 5544, apiPort: 9544,
})
try {
  const page = await device({ reducedMotion: 'reduce', hasTouch: true, viewport: { width: 1440, height: 900 } })
  page.setDefaultNavigationTimeout(60000)
  const scenes = Array.from({ length: 5 }, (_, i) =>
    `第${i + 1}场｜雨夜。镜${3*i+1} 雨落。镜${3*i+2} 旁白中浮现童年回忆。镜${3*i+3} 镜头推向窗外。${'屋外雨声渐弱。'.repeat(35)}`)
  const note = '场记衔接说明：雨伞始终留在门口。'
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'preview', project_id: 'canvas-project', title: '雨夜', index: 1, raw_text: [...scenes, note].join('\n') },
  })
  assert.ok(response.ok(), await response.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await restoreDivision(page, studio, 'preview')
  await button('智能划分').waitFor()
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  const sizes = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [1024, 440], [390, 844], [375, 768], [767, 800], [768, 800], [683, 384]]
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
    const en = locale === 'en-US'
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.reload()
    const reader = page.getByRole('region', { name: en ? 'Full chapter source' : '完整章节原文' })
    const list = page.getByRole('region', { name: en ? 'Scene list' : '场次列表' })
    const analyze = button(en ? 'AI scene division' : '智能划分')
    const passage = reader.getByText(/镜1 雨落/).first()
    await analyze.waitFor()
    await passage.hover()
    await page.mouse.wheel(0, 160)
    await page.waitForFunction(() => [...document.querySelectorAll('*')].some(node => node.scrollTop >= 100))
    const frames = new Map()
    const scan = async stage => {
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        const key = [locale, theme, width, height].join('-')
        await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))))
        const box = await reader.boundingBox()
        const panel = await list.isVisible() ? await list.boundingBox() : null
        assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height + 1, key + stage)
        assert.deepEqual(await page.getByRole('alert').allInnerTexts(), [], key + stage)
        const position = (await passage.boundingBox()).y
        if (!stage) frames.set(key, { box, panel, position })
        else {
          const before = frames.get(key)
          assert.deepEqual({ box, panel }, { box: before.box, panel: before.panel }, key + stage)
          assert.ok(Math.abs(position - before.position) < 6, [key, stage, position, before.position].join(' '))
        }
        await page.screenshot({ path: join(output, key + '-division-' + stage + '.jpg'), quality: 76, animations: 'disabled' })
        if (stage === 2) {
          const toggle = button(en ? 'Scene list' : '场次列表')
          if (!panel) await toggle.tap()
          const notes = button(en ? 'Notes (1)' : '说明 1 条')
          if (await notes.getAttribute('aria-expanded') !== 'true') await notes.press('Enter')
          const locate = button(en ? 'Locate note 1 in source' : '定位说明 1 原文')
          await locate.scrollIntoViewIfNeeded()
          assert.ok(await locate.evaluate(node => {
            const r = node.getBoundingClientRect()
            return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          }), key)
          await notes.click()
          if (!panel) await button(en ? 'View source text' : '查看原文').tap()
        }
      }
      console.log(locale, theme, stage)
      await page.setViewportSize({ width: 1440, height: 900 })
    }
    await scan(0)
    await controls({ hold_division: true })
    await analyze.click()
    await button(en ? 'Dividing scenes…' : '划分中…').waitFor()
    await scan(1)
    await controls({ hold_division: false })
    const discard = button(en ? 'Discard candidates' : '放弃候选')
    await discard.waitFor()
    await scan(2)
    await button(en ? 'Notes (1)' : '说明 1 条').click()
    await button(en ? 'Locate note 1 in source' : '定位说明 1 原文').click()
    const marker = button(en ? 'Note 1 · Continuity notes' : '说明 1 · 连续性说明')
    assert.equal(await marker.getAttribute('aria-pressed'), 'true')
    await reader.getByRole('radio', { name: en ? 'Keyboard or touch selection' : '键盘／触屏选择' }).locator('xpath=ancestor::label').click()
    const input = reader.getByRole('textbox')
    await input.focus()
    await input.press('ControlOrMeta+a')
    await input.press('ControlOrMeta+c')
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), [...scenes, note].join('\n'))
    await input.press('ArrowLeft')
    await discard.click()
    await analyze.waitFor()
  }
} finally {
  await cleanup()
}
