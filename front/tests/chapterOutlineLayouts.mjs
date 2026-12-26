import assert from 'node:assert/strict'

export const sizes = [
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
  await matrix(device, url, async (page, button, activate, theme, language) => {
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
        await activate(edit)
        const source = page.getByRole('textbox', { name: /^(章节原文|Chapter source)$/ })
        assert.equal(await source.inputValue(), '阿旧出场。灯亮。')
        await activate(button(/^(故事理解|Story understanding)$/))
        await page.getByText('谁点亮了灯？', { exact: true }).waitFor()
        await page.goto(url)
      } else {
        assert.equal(await input.inputValue(), revised + '暂存')
        await activate(button(/^(暂缓核对|Defer review)$/))
        await activate(button(/^(自定义|Customize)$/))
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
      console.log('PASS', key, theme === 'solid' ? 'keyboard' : 'touch')
    }
  })
}

export async function matrix(device, url, visit) {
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
      await visit(page, button, activate, theme, language)
    } finally { await page.close() }
  }
}

export async function checkJudgmentLayouts(device, url) {
  await matrix(device, url, async (page, button, activate, theme, language) => {
    const input = page.locator('textarea[aria-label="章节原文"],textarea[aria-label="Chapter source"]')
    const queue = page.getByRole('region', { name: /当前疑问|Open questions/ })
    const quote = queue.getByRole('button', { name: '眼镜属于工程师', exact: true })
    await activate(button(/车间 · (编辑章节|Edit chapter)/))
    await input.waitFor()
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      const key = [width, height, theme, language].join('-')
      console.log('CHECK judgment', key)
      if (width <= 1024 && !await input.isVisible()) await activate(button(/^(原文|Source)$/))
      await input.waitFor()
      await input.focus()
      await input.evaluate(el => el.setSelectionRange(63, 70))
      await activate(button(/^(故事理解|Story understanding)$/))
      await activate(button(/^(剧情事实|Story facts)$/))
      await activate(button(/^(核对选段|Review selection).*64/))
      const current = queue.locator('details[open] summary')
      assert.match(await current.innerText(), /陈述缺少前文物件的联系|missing a link to an earlier object/)
      await activate(quote)
      await input.waitFor()
      assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.value.slice(el.selectionStart, el.selectionEnd)]),
        [63, '眼镜属于工程师'])
      await activate(button(/^(返回判断|Return to judgment)$/))
      await page.waitForFunction(el => document.activeElement === el, await quote.elementHandle())
      console.log('PASS judgment', key)
    }
  })
}

export async function checkSavedLayouts(device, url, text, summary, ending) {
  await matrix(device, url, async (page, button, activate, theme, language) => {
    const edit = button(/车间 · (编辑章节|Edit chapter)/)
    const input = page.locator('textarea[aria-label="章节原文"],textarea[aria-label="Chapter source"]')
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      const key = [width, height, theme, language].join('-')
      console.log('CHECK saved', key)
      const overview = page.locator('p').filter({ hasText: '仍不相信' })
      assert.ok((await overview.innerText()).includes(summary))
      await fits(overview)
      if (width >= 1024) assert.equal(await page.locator('.chapter-table-preview').innerText(), text)
      await activate(edit)
      assert.equal(await input.inputValue(), text)
      await activate(button(/^(故事理解|Story understanding)$/))
      const outline = page.getByText(summary, { exact: true }).first()
      await outline.waitFor()
      // 双栏各自滚动，窄屏则切换原文和结果。
      if (width > 1024) {
        const results = page.getByRole('complementary', { name: /理解结果|Source understanding results/ })
        const top = await input.evaluate(el => el.scrollTop)
        const travel = await results.evaluate(el => {
          el.scrollTop = 0
          el.scrollTop = el.scrollHeight
          return el.scrollTop
        })
        assert.ok(travel > 0, 'results should scroll independently')
        assert.equal(await input.evaluate(el => el.scrollTop), top)
      }
      await activate(outline.locator('..').getByRole('button', { name: '不相信', exact: true }))
      assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), ending)
      console.log('PASS saved', key)
      await page.goto(url)
    }
  })
}
