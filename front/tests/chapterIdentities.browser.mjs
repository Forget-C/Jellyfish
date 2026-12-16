import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-identities-', port: 4999, apiPort: 8999, env: {},
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const name = field('故事身份名称')
  const search = field('搜索名称或原文提及')
  const mentioned = page.getByRole('checkbox', { name: '仅被谈及' })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const reopen = async () => {
    await page.goto(url)
    await page.getByRole('button', { name: /访客 · 编辑章节/ }).click()
    await button('原文理解').click()
    await button('故事身份').click()
  }
  await page.goto(url)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await field('章节名称').fill('访客')
  await raw.fill('🌙黑衣人是他自己。')
  await raw.evaluate(field => field.setSelectionRange(2, 5))
  await button('原文理解').click()
  await button('故事身份').click()
  const add = button('以选段建立身份')
  await add.click()
  await name.fill('匿名访客')
  await mentioned.check()
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const { data } = await (await created).json()
  assert.equal(data.source_identities[0].excerpt, '黑衣人')
  await reopen()
  assert.equal(await name.inputValue(), '匿名访客')
  assert.ok(await mentioned.isChecked())
  await name.fill('林渡')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await reopen()
  await search.fill('匿名访客')
  assert.equal(await name.count(), 0)
  for (const term of ['林渡', '黑衣人']) {
    await search.fill(term)
    assert.equal(await name.inputValue(), '林渡')
  }
  assert.ok(await button('保存').isDisabled())
  await button('第 2–4 字').click()
  assert.deepEqual(await raw.evaluate(field => [field.selectionStart, field.selectionEnd]), [2, 5])
  await raw.evaluate(field => field.setSelectionRange(6, 7))
  await page.getByText('请选择姓名、称谓或可辨认的描述').waitFor()
  assert.ok(await add.isDisabled())
} finally {
  await cleanup()
}
