import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const tail = '长稿最后一行。'
const raw = '林渡看向林宁。林先生在场。\n他看着他，扶住桌子。\n' + '窗外下雨。\n'.repeat(120) + tail
const identities = ['林渡', '林宁'].map((name, i) => ({
  unit: 1, name, excerpt: name, attributes: { kind: 'person' }, reason: '人物',
  roles: [{ name: '旅人', scope: i ? '未来' : '过去', unit: 1, excerpt: name, reason: '时间之门' }],
  aliases: [{ unit: 1, excerpt: '林先生', conditions: { place: '厅内' } }],
}))
const references = [['他', 1, 0], ['他', 2, 1], ['扶住桌子', 1, 0]].map(([excerpt, occurrence, person]) => ({
  excerpt, occurrence, role: excerpt === '他' ? '代词' : '省略主语', reason: '承接前句',
  targets: occurrence === 2 ? [0, 1] : [person], evidence: ['林渡看向林宁', ...(occurrence === 2 ? [{ excerpt: '林宁', occurrence: 1, purpose: '反证', condition: '如果他已离开' }] : [])], certainty: occurrence === 2 ? '多候选' : '已确定',
}))
const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-understanding-layouts-', port: 15152, apiPort: 18152,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS_GATE: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
process.stdout.write(output + '\n')
const url = origin + '/projects/canvas-project?tab=chapters'
async function prepare() {
  const page = await device({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const input = page.getByRole('textbox', { name: '章节原文', exact: true })
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('两次代词')
  await input.fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('取消分析').waitFor()
  await input.focus()
  await writeFile(join(output, 'browser.ready'), '')
  await button('自动身份 2').waitFor()
  assert.ok(await input.evaluate(el => el === document.activeElement))
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').waitFor()
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const { data } = await (await created).json()
  await send(studio + '/chapters/' + data.id, { source_classifications: [{
    id: 'rain', start: raw.indexOf('窗'), end: raw.indexOf('窗') + 5, excerpt: '窗外下雨。', category: '剧情正文',
  }, {
    id: 'tail', start: raw.indexOf(tail), end: raw.length, excerpt: tail, category: '剧情正文',
  }] }, 'PATCH')
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 2)
  await page.setViewportSize({ width: 375, height: 768 })
  await page.goto(url)
  await button(/两次代词 · 编辑章节/).tap()
  await button('故事理解').tap()
  await button('故事身份').tap()
  await button('合并身份').tap()
  await page.getByRole('textbox', { name: '调整理由' }).fill('预览期间更新')
  await button('预览影响').tap()
  await button('确认到草稿').waitFor()
  await send(studio + '/chapters/' + data.id, { condensed_text: '另一窗口的修改' }, 'PATCH')
  await button('确认到草稿').tap()
  await page.getByText(/预览已失效/).scrollIntoViewIfNeeded()
  await button('取消预览').tap()
  await page.close()
}
const sizes = [
  [375, 768], [683, 384], [768, 800], [1024, 440], [390, 844],
  [767, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
]
async function check(width, height, theme, language) {
  const key = [width + 'x' + height, theme, language].join('-')
  process.stdout.write(key + '\n')
  const page = await device({ viewport: { width, height }, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] })
  await page.addInitScript(({ theme, language }) => {
    localStorage.setItem('jellyfish_appearance', theme)
    localStorage.setItem('jellyfish_language', language)
  }, { theme, language })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const input = page.locator('textarea[aria-label="章节原文"],textarea[aria-label="Chapter source"]')
  const selected = () => input.evaluate(el => [el.selectionStart, el.value.slice(el.selectionStart, el.selectionEnd)])
  const scroll = locator => locator.evaluate(el => el.scrollTop)
  const results = page.getByRole('complementary', { name: /理解结果|Source understanding results/ })
  const narrow = width <= 1024
  try {
    await page.goto(url)
    await button(/两次代词 · (编辑章节|Edit chapter)/).tap()
    assert.equal(await input.inputValue(), raw)
    if (height === 384) await page.addStyleTag({ content: '[role=dialog] * { font-size: 18px !important }' })
    await button(language === 'en-US' ? 'Story understanding' : '故事理解').tap()
    assert.equal(await input.isVisible(), !narrow)
    const scope = field(/^(适用范围|Scope)$/).last()
    await scope.fill('未提交的范围')
    await page.getByText(/显示分类标记|Show category highlights/).tap()
    await button(new RegExp((raw.indexOf(tail) + 1) + '–' + raw.length)).tap()
    assert.deepEqual(await selected(), [raw.indexOf(tail), tail])
    await page.locator('mark').filter({ hasText: tail }).waitFor()
    assert.ok(await scroll(input) > 0)
    if (width === 1440) {
      await input.press('ControlOrMeta+c')
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), tail)
    }
    const top = await scroll(input)
    if (narrow) await button(/^(结果|Result)$/).tap()
    assert.equal(await scope.inputValue(), '未提交的范围')
    if (!narrow) {
      await field(/分类疑问|Question about this category/).last().tap()
      assert.ok(await scroll(results) > 0)
      assert.equal(await scroll(input), top)
    }
    if (width === 390) {
      await page.setViewportSize({ width: 1366, height: 768 })
      await input.waitFor()
      assert.deepEqual(await selected(), [raw.indexOf(tail), tail])
      await page.setViewportSize({ width, height })
      await scope.waitFor()
      assert.equal(await scope.inputValue(), '未提交的范围')
    }
    await scope.fill('')
    await button(/^(待核对|Pending review)$/).tap()
    const queue = page.getByRole('region', { name: /当前疑问|Open questions/ })
    await queue.locator('summary').tap()
    for (const [name, start, excerpt] of [['他', 17, '他'], [/林渡看向林宁/, 0, '林渡看向林宁'], [/林宁.*如果他已离开/, 4, '林宁']]) {
      const trigger = queue.getByRole('button', { name, exact: true })
      await trigger.scrollIntoViewIfNeeded()
      const prior = await scroll(results)
      if (width === 1440) await trigger.press('Enter')
      else await trigger.tap()
      assert.deepEqual(await selected(), [start, excerpt])
      await button(/返回判断|Return to judgment/).tap()
      await trigger.waitFor()
      await page.waitForFunction(el => document.activeElement === el, await trigger.elementHandle())
      assert.deepEqual(await selected(), [raw.indexOf(tail), tail])
      assert.equal(await scroll(results), prior)
    }
    await button(language === 'en-US' ? 'Automatic identities 2' : '自动身份 2').tap()
    const search = field(/搜索姓名或称谓|Search name or alias/)
    await search.fill('林先生')
    const articles = page.getByRole('dialog').last().getByRole('article')
    assert.equal(await articles.count(), 2)
    assert.match(await articles.first().innerText(), /过去/)
    assert.match(await articles.last().innerText(), /未来/)
    await articles.first().locator('summary').filter({ hasText: /逐处指代|Resolve references/ }).tap()
    await articles.first().getByRole('button', { name: '15 · 他' }).tap()
    await button(/返回判断|Return to judgment/).waitFor()
    assert.deepEqual(await selected(), [14, '他'])
    await button(/返回判断|Return to judgment/).tap()
    assert.equal(await search.inputValue(), '林先生')
    await button(/关闭清单|Close list/).tap()
    await button(/^(故事身份|Story identity)$/).tap()
    await button(/合并身份|Merge identities/).tap()
    await field(/调整理由|Reason for change/).fill('同一旅人的不同时期'.repeat(10))
    await button(/预览影响|Preview impact/).tap()
    const modal = page.getByRole('dialog', { name: /合并身份|Merge identities/ })
    for (const text of ['过去', '未来', '扶住桌子']) await modal.getByText(new RegExp(text)).first().waitFor()
    await button(/确认到草稿|Apply to draft/).tap()
    await button(/撤销调整|Undo change/).waitFor()
    await button(/编辑原文|Edit source text/).tap()
    assert.equal(await input.inputValue(), raw)
    process.stdout.write('PASS ' + key + '\n')
  } catch (error) {
    process.stderr.write((await page.locator('body').innerText()).slice(-1500) + '\n')
    throw error
  } finally { await page.close() }
}
try {
  await prepare()
  for (const [width, height] of sizes) {
    for (const theme of ['solid', 'mist']) {
      for (const language of ['en-US', 'zh-CN']) await check(width, height, theme, language)
    }
  }
} finally { await cleanup() }
