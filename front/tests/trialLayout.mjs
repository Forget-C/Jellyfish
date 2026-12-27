import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const en = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))

export async function trialLayout(page, left, right) {
  // 同一份已保存的选片。只在预检中检查确认按钮的可操作性，避免重复授权。
  const sizes = [[683, 384], [375, 768], [1024, 440], [767, 800], [768, 800],
    [1920, 1080], [1440, 900], [1366, 768], [1024, 768], [390, 844]]
  page.setDefaultTimeout(3000)
  for (const [width, height] of sizes) for (const locale of ['en-US', 'zh-CN']) for (const theme of ['mist', 'solid']) {
    const t = key => locale === 'zh-CN' ? key : en[key]
    const button = (name, root = page) => root.getByRole('button', { name: t(name), exact: true })
    const tap = (name, root) => button(name, root).tap()
    const key = [width, height, locale, theme].join('/')
    console.log('start', key)
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await page.setViewportSize({ width, height })
    await page.reload()
    await tap('生成控制')
    assert.equal(await page.evaluate(() => document.documentElement.lang), locale)
    const background = await page.locator('.canvas-workbench').first().evaluate(el => getComputedStyle(el).getPropertyValue('--wb-background-image').trim())
    assert.match(background, theme === 'mist' ? /^linear-gradient/ : /^none$/)

    const panel = name => page.locator('[role="dialog"], [role="complementary"], aside').and(page.getByLabel(t(name), { exact: true }))
    const drawer = panel('生成控制')
    const door = drawer.getByRole('button', { name: /开门/ })
    if (await door.getAttribute('aria-expanded') !== 'true') await door.tap()
    await drawer.getByRole('article').getByRole('button', { name: t('定位原卡') }).tap()
    const prompt = page.getByRole('textbox', { name: t('模型正文'), exact: true })
    assert.match(await prompt.innerText(), /片尾$/)
    await button('预检运行').tap({ trial: true })
    await prompt.press('ControlOrMeta+a')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowLeft')
    assert.equal(await page.evaluate(() => window.getSelection().toString()), '尾')
    await page.keyboard.press('Escape')
    await page.locator('.wb-details:visible').waitFor({ state: 'hidden' })
    await tap('生成控制')

    const exit = drawer.getByRole('button', { name: /离开/ })
    if (await exit.getAttribute('aria-expanded') !== 'true') await exit.tap()
    await drawer.getByText(t('尚未建卡')).waitFor()
    if (await door.getAttribute('aria-expanded') !== 'true') await door.tap()
    await drawer.getByRole('article').getByRole('checkbox').check()
    const filter = drawer.getByLabel(t('筛选生成卡'))
    await filter.selectOption('视频')
    await drawer.getByText(locale === 'zh-CN' ? '已选 1 张，筛选外 1 张' : '1 selected, 1 outside the filter').waitFor()
    await filter.selectOption('全部')
    await tap('核对本次生成', drawer)
    await drawer.getByText(t('费用未知')).first().tap()
    await drawer.getByText(/1 张卡.*3 张图片|1 cards.*3 images/).first().waitFor()
    await drawer.locator('details > summary').first().tap()
    const preview = drawer.getByRole('region', { name: t('实际提交文本'), exact: true })
    await preview.getByRole('button').tap()
    await preview.getByText(/日落湖面。.*片尾/).waitFor()
    await drawer.locator('details > summary').first().tap()
    await button('确认生成就绪项', drawer).tap({ trial: true })
    await button('确认生成就绪项', drawer).press('Tab')
    assert.ok(await button('取消核对', drawer).evaluate(el => document.activeElement === el))
    await tap('取消核对', drawer)
    await tap('画布成果', drawer)

    const results = panel('画布成果')
    await results.getByRole('button', { name: /test$/ }).first().tap()
    await tap('选帧为图片', results)
    const slider = results.getByRole('slider', { name: t('视频时间位置') })
    await slider.tap()
    assert.ok(Number(await slider.inputValue()) > 0)
    await button('使用此帧', results).tap({ trial: true })
    await tap('选帧为图片', results)
    await slider.waitFor({ state: 'hidden' })
    await tap('返回画布文件', results)

    await tap('镜头选片', results)
    const choice = (name, id) => results.getByRole('button', { name: t(name) + ' · ' + id.slice(0, 8), exact: true })
    await choice('试看', left).tap()
    await choice('对比', right).tap()
    await results.locator('img[data-preview-file-id]').nth(1).evaluate(img => img.decode())
    await results.getByText(t('原输入与依据'), { exact: true }).first().tap()
    await results.getByText('夕阳', { exact: true }).first().waitFor()
    await results.getByText(t('暂无匹配报告')).first().waitFor()

    await tap('设计预览', results)
    await tap('全画布', results)
    await tap('正式连播', results)
    await tap('下一段', results)
    const player = results.getByRole('region', { name: t('实际成果') })
    await player.locator('video').waitFor()
    if (width === 390 || width === 683) {
      await tap('全屏', player)
      await page.waitForFunction(() => !!document.fullscreenElement)
      await tap('暂停连播', player)
      await button('继续连播', player).waitFor()
      await tap('退出全屏', player)
      await page.waitForFunction(() => !document.fullscreenElement)
    }
    await player.press('Shift+ArrowRight')
    await player.locator('strong').filter({ hasText: '离开' }).waitFor()
    await tap('上一镜', results)
    await results.getByText(t('视频片段') + ' 1').first().waitFor()
    await choice('试看', right).tap()
    await tap('返回已选', results)
    await tap('返回设计预览', results)
    await tap('镜头选片', results)
    const locate = button('定位镜头', results).first()
    await locate.press('Enter')
    await page.waitForFunction(() => document.activeElement?.closest('[data-card-id]')?.dataset.cardId === 'door')
    await tap('返回画布成果')
    await page.waitForFunction(() => document.activeElement?.closest('.wb-details'))
    assert.ok(await locate.evaluate(el => document.activeElement === el))
    console.log('pass', key)
  }
}

// 独立草稿避免改动试拍成果。暂停真实保存请求，切换抽屉后再放行并核实回执。
export async function pendingLayout(page, origin) {
  const { openCardList } = await import('./generationCanvasWorkbench.browser-helpers.mjs')
  await page.goto(origin + '/canvases')
  await page.getByRole('button', { name: /新建画布/ }).click()
  await page.waitForURL(/\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  await openCardList(page, '模型生成')
  await page.getByRole('button', { name: '图片生成卡', exact: true }).click()
  const prompt = page.getByRole('textbox', { name: '模型正文', exact: true })
  const saved = text => page.waitForResponse(r => r.request().method() === 'PUT' &&
    new URL(r.url()).pathname.endsWith('/' + id) && r.request().postData().includes(text))
  const initial = saved('晨光')
  await prompt.fill('晨光')
  const [card] = (await initial).request().postDataJSON().document.cards
  for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await page.reload()
    const editor = page.getByRole('textbox', { name: locale === 'zh-CN' ? '模型正文' : en['模型正文'], exact: true })
    const open = () => page.locator('[data-card-id="' + card.id + '"]').press('Enter')
    await open()
    const text = '未存正文 ' + locale + theme
    const receipt = saved(text)
    const blocked = Promise.withResolvers()
    const resume = Promise.withResolvers()
    await page.route('**/generation-canvases/' + id + '*', async route => {
      if (route.request().method() === 'PUT') {
        blocked.resolve()
        await resume.promise
      }
      await route.continue()
    })
    try {
      await editor.fill(text)
      await Promise.race([blocked.promise, receipt.then(() => assert.fail('保存请求未暂停'))])
      await editor.press('Escape')
      const results = page.getByRole('button', { name: locale === 'zh-CN' ? '画布成果' : en['画布成果'], exact: true })
      await results.tap()
      await page.getByRole('button', { name: locale === 'zh-CN' ? '关闭详情' : en['关闭详情'], exact: true }).tap()
      await open()
      assert.equal(await editor.innerText(), text)
    } finally {
      resume.resolve()
      await page.unrouteAll({ behavior: 'wait' })
    }
    assert.ok((await receipt).ok())
    console.log('pending', id, locale, theme)
  }
}
