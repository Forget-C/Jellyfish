import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-shooting-layout-', port: 49471, apiPort: 49472, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device({ hasTouch: true, reducedMotion: 'reduce' })
const results = {}
let key
try {
  const { send } = storyboardRequests(page)
  const chapter = studio + '/chapters/choice'
  const query = '?project_id=canvas-project'
  const raw_text = '甲乙。起身。转身。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const source_identities = ['甲', '乙'].map((name, i) => ({
    id: ['a', 'b'][i], name, start: i, end: i + 1, excerpt: name, source: 'manual', mentioned_only: false,
    references: i ? [] : [{ start: 3, end: 5, excerpt: '起身', targets: ['a', 'b'], certainty: '多候选',
      evidence: [{ start: 0, end: 2, excerpt: '甲乙' }] }],
  }))
  await send(studio + '/chapters', { id: 'choice', project_id: 'canvas-project', title: '选择', index: 0,
    raw_text, source_identities })
  const sizes = [[683, 384], [375, 768], [768, 800], [767, 800], [1920, 1080], [1440, 900], [1366, 768], [1024, 768], [1024, 440], [390, 844]]
  const home = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(home)
  for (const locale of ['en-US', 'zh-CN']) for (const theme of ['mist', 'solid']) {
    const en = locale === 'en-US'
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    const button = name => page.getByRole('button', { name, exact: true })
    for (const [width, height] of sizes) {
      key = [locale, theme, width, height].join('-')
      console.log(key)
      results[key] = []
      const capture = async stage => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), key)
        await page.screenshot({ path: output + '/' + key + '-' + stage + '.jpg', quality: 78, animations: 'disabled' })
        results[key].push(stage)
      }
      const captureDialog = async (stage, action) => {
        await action.tap({ trial: true })
        await action.evaluate(async node => {
          const dialog = node.closest('[role="dialog"]')
          await Promise.all(dialog.getAnimations().map(animation => animation.finished))
        })
        assert.ok(await action.evaluate(node => {
          const box = node.getBoundingClientRect()
          return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && box.top >= 0
        }), key + stage)
        await capture(stage)
      }
      const draft = chapter + '/storyboard-drafts/' + randomUUID() + query
      await send(chapter, { source_identities }, 'PATCH')
      await send(draft, { revision: 0, stage: 'configure', name: key, source_version,
        scenes: [{ id: 'one', title: '动作一', span: { start: 3, end: 6 } },
          { id: 'two', title: '动作二', span: { start: 6, end: 9 } }],
        source_notes: [{ id: 'cast', category: 'excluded', span: { start: 0, end: 3 } }] }, 'PUT')
      await page.setViewportSize({ width, height })
      await page.goto(home)
      await button(en ? 'canvases' : '画布').tap()
      await page.getByRole('button', { name: new RegExp('^' + key) }).tap()
      const input = page.getByLabel(en ? 'Adaptation notes' : '改编说明', { exact: true })
      await input.fill('旁人起身')
      await button(en ? 'View source and evidence' : '查看原文与证据').press('Enter')
      await page.getByText('甲乙', { exact: true }).waitFor()
      assert.equal(await input.inputValue(), '旁人起身')
      await button(en ? 'Leave open in this plan' : '本方案保留留白').scrollIntoViewIfNeeded()
      const range = page.getByRole('navigation', { name: en ? 'Scene range' : '场次范围' })
      if (width < 768) {
        const picker = range.getByRole('combobox')
        assert.ok((await picker.boundingBox()).y < (await input.boundingBox()).y, key)
      }
      await capture('references')
      await button(en ? 'Use 甲 in this plan only' : '仅本方案选用甲').tap()
      const saved = page.getByText(en ? 'This plan refers to 甲' : '本方案指向甲', { exact: true })
      await saved.waitFor()
      const feedback = button(en ? 'Apply to chapter' : '反馈到章节')
      await feedback.press('Enter')
      assert.ok(await button(en ? 'Confirm as story canon and apply' : '确认为故事设定并反馈').isDisabled())
      await captureDialog('feedback', button(en ? 'Keep local' : '暂不反馈'))
      await button(en ? 'Keep local' : '暂不反馈').tap()
      await feedback.waitFor()
      const updated = structuredClone(source_identities)
      Object.assign(updated[0].references[0], { certainty: '已确定', targets: ['b'] })
      await send(chapter, { source_identities: updated }, 'PATCH')
      await page.reload()
      await saved.waitFor()
      await button(en ? 'Preview sync impact' : '预览同步影响').tap()
      const dialog = page.getByRole('dialog').filter({ hasText: en ? 'Conflicting manual decisions' : '人工决定冲突' })
      assert.match(await dialog.innerText(), /动作一.*起身/)
      await captureDialog('sync', button(en ? 'Defer sync' : '暂缓同步'))
      await button(en ? 'Keep as adaptation' : '保留为明确改编').tap()
      await button(en ? 'Sync understanding' : '同步理解').tap()
      const adapted = page.getByText(en ? 'Adapted in this plan to 甲' : '本方案改编为甲', { exact: true })
      await adapted.waitFor()
      await page.reload()
      await adapted.scrollIntoViewIfNeeded()
      await capture('reopened')
    }
  }
  assert.equal(Object.keys(results).length, 40)
} catch (error) {
  console.error(key, (await page.locator('body').innerText()).slice(-1200))
  await page.screenshot({ path: output + '/failure.png' })
  throw error
} finally {
  await writeFile(output + '/layouts.json', JSON.stringify(results, null, 2))
  await cleanup()
}
