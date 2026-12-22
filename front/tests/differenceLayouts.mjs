import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'

async function matrix(page, output, kind, open, verify, entry, finish) {
  const touch = await page.context().newCDPSession(page)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const tap = target => touchTarget(touch, target)
  for (const locale of ['en-US', 'zh-CN']) for (const theme of ['mist', 'solid']) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    if (entry) await page.goto(typeof entry === "function" ? await entry() : entry)
    else await page.reload()
    const en = locale === 'en-US'
    const button = name => page.getByRole('button', { name, exact: true }).last()
    try {
      await open(en, button)
      const sizes = [[683,384],[375,768],[390,844],[767,800],[768,800],[1024,440],[1024,768],[1366,768],[1440,900],[1920,1080]]
      for (const [width, height] of sizes) {
        const key = [kind, locale, theme, width, height].join('-')
        console.log(key)
        await page.setViewportSize({ width, height })
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
        await verify(en, button, tap)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await page.screenshot({ path: output + '/' + key + '.png' })
        appendFileSync(output + '/layouts.log', key + '\n')
      }
      if (finish) await finish(en, button, theme, tap)
    } catch (error) {
      console.log(output, (await page.locator('body').innerText()).slice(-700))
      throw error
    }
  }
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await touch.detach()
}

export async function sourceLayouts(page, output, source, repaired, entry) {
  await matrix(page, output, 'source', async (en, button) => {
    await button(en ? 'Source consistency check' : '原文一致性检查').click()
    await button(en ? 'Check results' : '检查结果').click()
    const report = page.getByRole('dialog', { name: en ? 'Source consistency results' : '原文一致性检查结果' })
    for (const n of [1, 2]) {
      await report.getByRole('combobox', { name: en ? 'Issue ' + n + ' type' : '问题' + n + '性质' }).click()
      await page.locator('.ant-select-dropdown:visible').getByText(en ? 'Source issue requires correction' : '原文异常，需要修复', { exact: true }).last().click()
    }
    await report.getByLabel(en ? 'Issue 2 resolution' : '问题2处理意见').fill('指车尾')
    await button(en ? 'Generate correction' : '生成修复建议').click()
    await button(en ? 'Next change' : '下一处').waitFor()
  }, async (en, button, tap) => {
    const next = button(en ? 'Next change' : '下一处')
    await next.waitFor({ timeout: 3000 })
    const left = page.getByLabel(en ? 'Before' : '修改前', { exact: true })
    const right = page.getByLabel(en ? 'After' : '修改后', { exact: true })
    assert.equal(await left.textContent(), source)
    assert.equal(await right.textContent(), repaired)
    await tap(button(en ? 'Back to report' : '返回报告'))
    assert.equal(await page.getByLabel(en ? 'Issue 2 resolution' : '问题2处理意见').inputValue(), '指车尾')
    await button(en ? 'Preview corrections' : '查看修复预览').press('Enter')
    await next.press('Enter')
    assert.ok(await next.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'))
    for (let i = 0; i < await left.locator('mark').count(); i++) {
      if (await left.locator('mark[aria-current=true]').textContent() === '另一侧') break
      await tap(next)
    }
    assert.equal(await right.locator('mark[aria-current=true]').textContent(), '车尾')
    for (const pane of [left, right]) {
      const mark = pane.locator('mark[aria-current=true]')
      await mark.scrollIntoViewIfNeeded()
      assert.ok(await mark.evaluate(el => {
        const { x, y, width, height } = el.getClientRects()[0]
        return document.elementFromPoint(x + width / 2, y + height / 2) === el
      }))
    }
    await button(en ? 'Apply correction' : '应用修复稿').click({ trial: true })
  }, entry, async (en, button, theme, tap) => {
    const sizes = en ? [[683,384], [375,768]] : [[767,800], [768,800]]
    const [width, height] = sizes[theme === 'mist' ? 0 : 1]
    await page.setViewportSize({ width, height })
    const apply = button(en ? 'Apply correction' : '应用修复稿')
    if (theme === 'mist') await tap(apply)
    else await apply.press('Enter')
    await apply.waitFor({ state: 'hidden' })
    assert.equal(await page.getByLabel(en ? 'Chapter source' : '章节原文', { exact: true }).inputValue(), repaired)
    console.log('Applied', width, height)
  })
}

export async function objectLayouts(page, output, read, entry) {
  const revision = (await read()).revision
  await matrix(page, output, 'objects', async (en, button) => {
    await button(en ? 'Manage all scene objects' : '全场对象管理').click()
    const expand = button(en ? 'Expand members' : '展开成员')
    await expand.or(button(en ? 'Collapse members' : '收起成员')).waitFor()
    if (await expand.isVisible()) await expand.click()
    await button(en ? 'Locate 甲组 · 小张' : '定位甲组 · 小张').press('Enter')
    await page.getByRole('radio', { name: en ? 'Keep current description' : '保留当前描述' }).press('Space')
  }, async (en, button, tap) => {
    const locate = async group => {
      const toggle = button(en ? 'Switch object' : '切换对象')
      const narrow = page.viewportSize().width < 768
      await toggle.waitFor({ state: narrow ? 'visible' : 'hidden' })
      if (narrow) await tap(toggle)
      const target = button((en ? "Locate " : "定位") + group + "组 · 小张")
      await tap(target)
      if (narrow) await target.waitFor({ state: "hidden", timeout: 4000 })
      const custom = page.getByRole("radio", { name: en ? "Custom name" : "自定义名称" })
      await custom.waitFor({ state: group === "甲" ? "hidden" : "visible" })
    }
    await locate('乙')
    await page.getByRole('radio', { name: en ? 'Custom name' : '自定义名称' }).press('Space')
    const input = page.getByRole('textbox', { name: en ? 'Name in this scene' : '本场名称' })
    const long = 'Station attendant '.repeat(4).trim()
    await input.fill(' ')
    await page.getByRole('alert').filter({ hasText: en ? 'Enter a scene object name' : '请填写本场名称' }).first().scrollIntoViewIfNeeded()
    assert.ok(await button(en ? 'Save changes' : '保存修改').isDisabled())
    await input.fill(long, { timeout: 3000 })
    await input.press('ArrowLeft')
    const original = page.viewportSize()
    await page.setViewportSize({ width: original.width === 767 ? 768 : 767, height: original.height })
    await button(en ? "Switch object" : "切换对象").waitFor({ state: original.width === 767 ? "hidden" : "visible" })
    await page.setViewportSize(original)
    assert.ok(await input.evaluate(el => document.activeElement === el && el.selectionStart === el.value.length - 1))
    await page.getByRole('radio', { name: en ? 'Use new description' : '使用新描述' }).press('Space')
    await locate('甲')
    assert.ok(await page.getByRole('radio', { name: en ? 'Keep current description' : '保留当前描述' }).isChecked())
    await locate('乙')
    assert.equal(await input.inputValue(), long)
    await page.getByRole('region', { name: en ? 'Combined preview' : '组合预览' }).getByText(new RegExp(long)).waitFor()
    await button(en ? 'Save changes' : '保存修改').click({ trial: true })
  }, entry)
  assert.equal((await read()).revision, revision)
  await page.goto(entry)
}

async function touchTarget(touch, target) {
  await target.waitFor()
  await target.evaluate(node => Promise.allSettled(node.closest("[role=dialog]")?.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished) ?? []))
  await target.click({ trial: true, timeout: 4000 })
  const box = await target.evaluate(el => {
    const box = el.getBoundingClientRect()
    const {x, y, width, height} = box
    if (!el.contains(document.elementFromPoint(x + width / 2, y + height / 2))) throw new Error('Touch center obscured ' + el.innerText)
    return {x, y, width, height}
  })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
