import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { closeCanvasDetails, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url)))

export function deliveryLayout(page, layout, output, touch) {
  const [width, height, theme, language] = layout?.split(',') ?? []
  const linkedScope = (width === '1024' && height === '768') || width === '768'
  let active = false
  const t = key => active && language === 'en-US' ? english[key] ?? key : key
  const button = name => page.getByRole('button', { name: t(name), exact: true })
  const activate = target => active && touch ? target.tap() : target.click()
  const click = name => activate(button(name))
  const label = key => page.getByLabel(t(key), { exact: true })
  const shot = name => page.screenshot({ path: output + '/' + layout + '-' + name + '.png', animations: 'disabled' })
  const local = '手持低机位' + '从窗外向室内缓慢推进。'.repeat(12) + '画布末尾'
  const proposed = '固定机位' + '窗外远景，缓慢摇向桌面。'.repeat(12) + '方案末尾'
  return {
    t, activate,
    async start(list, name) {
      active = true
      await page.setViewportSize({ width: Number(width), height: Number(height) })
      await page.addInitScript(({ theme, language }) => {
        localStorage.setItem('jellyfish_appearance', theme)
        localStorage.setItem('jellyfish_canvas_appearance', theme)
        localStorage.setItem('jellyfish_language', language)
      }, { theme, language })
      await page.goto(list)
      await activate(page.getByRole('button', { name, exact: true }))
      assert.equal(await page.locator('html').getAttribute('lang'), language)
      console.log('start', layout)
    },
    async preview() {
      await label('交付准备预览').waitFor()
      await button('交付并打开新画布').scrollIntoViewIfNeeded()
      if (width === '375') {
        const body = await page.locator('body').innerText()
        for (const text of ['正面体态参考', '标题末尾', t('缺正文，请编写')]) assert.ok(body.includes(text), text)
      }
      await shot('preview')
    },
    async edit(first, read) {
      const details = await openCanvasCard(page, first.card_id)
      const background = await page.locator('.canvas-workbench').first().evaluate(el => getComputedStyle(el).getPropertyValue('--wb-background-image'))
      assert.equal(background.includes('linear-gradient'), theme === 'mist')
      await activate(details.getByRole('button', { name: t('当前画布设计') }))
      const input = label('设计要求')
      const original = await input.inputValue()
      await input.fill(local)
      if (width === '767') {
        await input.press('Tab')
        await input.tap()
        assert.equal(await input.inputValue(), local)
      }
      await click('预览影响')
      await click('取消预览')
      assert.equal(await input.inputValue(), original)
      await input.fill(local)
      await click('预览影响')
      await click('采用设计')
      await click('完成')
      await closeCanvasDetails(page)
      await click('保存画布')
      await label('画布保存状态').filter({ hasText: t('已保存') }).waitFor()
      assert.equal((await read()).document.cards.find(c => c.id === first.card_id).design_requirements.cinematography, local)
      console.log('edit')
    },
    async compare(first, read) {
      await click('编辑摄影方向')
      await page.getByLabel(t('摄影场次')).selectOption('mill')
      await label('本场摄影方向').fill(proposed)
      const saved = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
      await click('采用摄影方向')
      assert.ok((await saved).ok())
      if (linkedScope) {
        await click('编辑镜头')
        await label('持物').first().fill('右手松开怀表，收回前臂')
        const updated = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
        await click('保存镜头')
        assert.ok((await updated).ok())
      }
      await click('查看设计差异')
      const panel = label('设计差异')
      if (linkedScope) {
        await label('筛选专业').selectOption('continuity')
        const linked = panel.getByRole('checkbox', { name: t('一起采用配套声画') })
        if (touch) await linked.tap()
        else await linked.check()
        await button('更新画布').waitFor()
        await shot('linked')
        if (touch) await linked.tap()
        else await linked.uncheck()
        assert.equal(await button('更新画布').count(), 0)
      }
      await label('筛选专业').selectOption('camera')
      const camera = panel.locator('details').filter({ hasText: t('摄影与拍法') }).last()
      const choice = camera.getByLabel(t('冲突取舍'))
      await choice.selectOption('keep')
      assert.ok((await camera.innerText()).includes('摄影机全程跟拍'))
      for (const value of [local, proposed]) assert.ok((await camera.innerText()).includes(value))
      await choice.selectOption('')
      assert.equal(await button('更新画布').count(), 0)
      await choice.selectOption('keep')
      await button('更新画布').scrollIntoViewIfNeeded()
      await shot('comparison')
      const applied = page.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
      await click('更新画布')
      const receipt = (await (await applied).json()).data
      assert.deepEqual(receipt.kept, { [first.card_id]: ['camera'] })
      assert.equal((await read()).revision, receipt.canvas_revision)
      console.log('keep', receipt)
      await click('收起设计差异')
      await click('查看设计差异')
      await camera.getByText(t('摄影与拍法') + ' · ' + t('已保留画布')).waitFor()
      await click('收起设计差异')
    },
  }
}
