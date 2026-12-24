import assert from 'node:assert/strict'

const sizes = [
  [375, 768], [683, 384], [768, 800], [1024, 440], [390, 844],
  [767, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
]

async function fits(locator) {
  assert.ok(await locator.evaluate(el => {
    el.scrollIntoView({ block: 'end', behavior: 'instant' })
    const box = el.getBoundingClientRect()
    return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
      box.left >= 0 && box.right <= innerWidth + 1 &&
      el.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 5))
  }), 'clipped or obscured text')
}

// 每个主题和语言保留同一窗口，跨断点时继续使用尚未应用的自定义输入。
export async function checkLayouts(device, url, revised, list = false) {
  for (const theme of ['solid', 'mist']) for (const language of ['en-US', 'zh-CN']) {
    const page = await device({ viewport: { width: 375, height: 768 }, hasTouch: true })
    const button = name => page.getByRole('button', { name, exact: true })
    const activate = async control => {
      await control.scrollIntoViewIfNeeded()
      if (theme === 'solid') await control.press('Enter')
      else await control.tap()
    }
    try {
      await page.addInitScript(({ theme, language }) => {
        localStorage.setItem('jellyfish_appearance', theme)
        localStorage.setItem('jellyfish_language', language)
      }, { theme, language })
      await page.goto(url)
      const edit = button(/亮灯 · (编辑章节|Edit chapter)/)
      const input = page.getByLabel(/自定义大纲概述|CustomizeOutline summary/)
      if (list) {
        const search = page.getByRole('searchbox', { name: /^(搜索章节|Search chapters)$/ })
        const found = page.waitForResponse(response => {
          const request = new URL(response.url())
          return request.pathname.endsWith('/chapters') && request.searchParams.get('q') === '一束微光'
        })
        await search.fill('一束微光')
        assert.ok((await found).ok())
      } else {
        await activate(edit)
        await activate(button(/^(故事理解|Story understanding)$/))
        await activate(button(/^(核对大纲更新|Review outline updates)$/))
        await activate(button(/^(自定义|Customize)$/))
        assert.equal(await input.inputValue(), revised)
        await input.fill(revised + '暂存')
      }
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        const key = [list ? 'list' : 'comparison', width, height, theme, language].join('-')
        console.log('CHECK', key)
        if (list) {
          const summary = page.locator('p').filter({ hasText: '一束微光' })
          assert.ok((await summary.innerText()).includes(revised))
          await fits(summary)
          if (width >= 1024) await page.getByText('阿旧出场。灯亮。', { exact: true }).waitFor()
          await edit.click({ trial: true })
        } else {
          assert.equal(await input.inputValue(), revised + '暂存')
          const show = button(/^(预览完整大纲|Preview entire outline)$/)
          await show.click({ trial: true })
          await activate(show)
          const preview = page.getByRole('region', { name: /^(完整大纲|Entire outline)$/ })
          const overview = preview.locator('p').first()
          assert.ok((await overview.innerText()).includes(revised + '暂存'))
          assert.ok(await preview.evaluate(el => el.contains(document.activeElement)))
          await fits(overview)
          await activate(button(/^(关闭预览|Close preview)$/))
          assert.equal(await input.inputValue(), revised + '暂存')
          assert.ok(await show.evaluate(el => el === document.activeElement), 'preview focus lost')
        }
        console.log('PASS', key, list ? 'search, edit trial' : theme === 'solid' ? 'keyboard' : 'touch')
      }
      if (list) await activate(edit)
    } finally { await page.close() }
  }
}
