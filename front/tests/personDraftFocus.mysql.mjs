import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))
process.env.S05A_NO_GENERATION = '1'
const { origin, device, studio, cleanup } = await storyRuntime({
  prefix: 's05a5_t12-', port: 28412, apiPort: 29412, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  for (const [width, height, language, theme, library] of [
    [390, 844, 'en-US', 'solid', true],
    [683, 384, 'zh-CN', 'mist', false],
    [1440, 900, 'en-US', 'mist', false],
    [375, 768, 'zh-CN', 'solid', true],
  ]) {
    const page = await device({ viewport: { width, height }, hasTouch: true })
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('jellyfish_language', language)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { language, theme })
    const { send } = storyboardRequests(page)
    const t = key => language === 'en-US' ? english[key] ?? key : key
    const dialog = page.getByRole('dialog', { name: t('智能创建'), exact: true })
    const button = key => dialog.getByRole('button', { name: t(key), exact: true })
    const project = library ? null : await send(studio + '/projects', {
      id: crypto.randomUUID(), name: '雨夜的长镜头与角色定妆'.repeat(4), style: '真人都市',
    })
    const open = async () => {
      const name = library ? t('新建{{label}}').replace('{{label}}', t('演员')) : t('新建')
      await page.getByRole('button', { name, exact: true }).first().tap()
      await page.getByRole('button', { name: new RegExp('^' + t('智能创建')) }).tap()
      await dialog.waitFor()
      assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
    }
    await page.goto(origin + (library ? '/assets?tab=actor' : '/projects/' + project.id + '?tab=actors'))
    await open()
    const field = dialog.getByRole('textbox', { name: t('外貌要求'), exact: true })
    await field.fill('夜雨下的银发')
    await page.waitForFunction(() => Object.values(localStorage).some(value => value.includes('夜雨下的银发')))
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find(key => localStorage[key].includes('夜雨下的银发'))
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage[key]), views: ['RIGHT'] }))
    })
    await page.reload()
    await open()
    await button('恢复本机草稿').press('Enter')
    const warning = dialog.getByText(t('旧视角已不可用，请重新选择。'))
    await warning.waitFor()
    const view = dialog.getByRole('combobox', { name: t('视角') + ' 1' })
    await view.and(page.locator(':focus')).waitFor({ state: 'attached', timeout: 3000 })
    assert.equal(await field.inputValue(), '夜雨下的银发')
    assert.equal(await button('生成候选').isDisabled(), true)
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth))
    const box = await warning.boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= height, JSON.stringify(box))
    await page.keyboard.press('Enter')
    await page.getByText(t('正面'), { exact: true }).last().tap()
    await warning.waitFor({ state: 'hidden' })
    await button('返回').press('Enter')
    await page.getByRole('button', { name: t('保留本机稿并离开') }).tap()
    await dialog.waitFor({ state: 'hidden' })
    process.stdout.write(JSON.stringify({ width, height, language, theme, library, box }) + '\n')
    await page.context().close()
  }
} finally {
  await cleanup()
}
