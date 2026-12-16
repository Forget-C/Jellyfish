import assert from 'node:assert/strict'
import { writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const sizes = [
  [375, 768], [683, 384], [768, 800], [1024, 440], [390, 844],
  [767, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
]
const source = '窗外下雨。\n'.repeat(120) + '林渡走来，他坐下。'
const { origin, output, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-editor-layouts-', port: 5570, apiPort: 9570,
  env: { CANVAS_BROWSER_ANALYSIS_GATE: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: source, category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
  ] }) },
})
console.log(output)
const gate = join(output, 'browser.ready')
const url = origin + '/projects/canvas-project?tab=chapters'
async function check(width, height, theme, language) {
  const key = [width + 'x' + height, theme, language].join('-')
  console.log(key)
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true })
  context.setDefaultTimeout(12000)
  await context.addInitScript(({ theme, language }) => {
    window.__ENV = { BACKEND_URL: location.origin }
    localStorage.setItem('jellyfish_appearance', theme)
    localStorage.setItem('jellyfish_language', language)
  }, { theme, language })
  let page = await context.newPage()
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = () => field(/^(章节原文|Chapter source)$/)
  const title = () => field(/^(章节名称|Chapter name)$/)
  const back = () => button(/^(返回|Back)$/).tap()
  const edit = () => button(new RegExp(key + ' · (编辑章节|Edit chapter)')).tap()
  const shot = name => page.screenshot({ path: join(output, key + '-' + name + '.png'), animations: 'disabled' })
  try {
    await page.goto(url)
    await button(/新建章节|Create chapter/).tap({ timeout: 20000 })
    await title().fill(key)
    assert.equal(await button(language === 'en-US' ? 'Analyze source' : '分析原文').count(), 1)
    const analyze = button(/分析原文|Analyze source/)
    assert.ok(await analyze.isDisabled())
    await raw().fill(source)
    await analyze.tap()
    const create = button(/创建并继续|Create and continue/)
    const cancel = button(/取消分析|Cancel analysis/)
    await cancel.waitFor()
    assert.ok(await create.isDisabled())
    await shot('progress')
    await cancel.tap()
    await writeFile(gate, '')
    // 固定的提供方回复无法覆盖这段正文，实际 Worker 必须报告失败。
    await raw().fill('无法对应的段落')
    await analyze.tap({ timeout: 15000 })
    await page.getByText(/分析结果未能完整对应原文/).first().waitFor({ timeout: 10000 })
    await shot('error')
    await raw().fill(source)
    await analyze.tap({ timeout: 15000 })
    await page.getByText(/待核对 0|Pending review 0/).first().waitFor({ timeout: 15000 })
    await unlink(gate)
    const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
    await create.tap()
    const chapter = (await (await created).json()).data
    await button(/新建画布|New canvas/).waitFor()
    await back()
    await title().waitFor({ state: 'hidden' })
    await edit()
    assert.equal(await raw().inputValue(), source)
    await shot('editor')
    await button(/原文理解|Source understanding/).tap()
    const results = page.getByRole('complementary', { name: /理解结果|Source understanding results/ })
    // 1024px 视口扣除项目侧栏后，编辑器宽度不足 824px。
    const narrow = width <= 1024
    assert.equal(await raw().isVisible(), !narrow)
    const scroll = locator => locator.evaluate(el => el.scrollTop)
    if (!narrow) {
      const body = page.getByRole('region', { name: /正文编辑|Edit text/ })
      const [left, right] = await Promise.all([body.boundingBox(), results.boundingBox()])
      assert.ok(left.x + left.width < right.x && Math.abs(left.y - right.y) < 2)
    }
    await button(/1–729/).tap()
    assert.equal(await raw().evaluate(el => document.activeElement === el && el.value.slice(el.selectionStart, el.selectionEnd)), source)
    await raw().press('ArrowRight')
    if (narrow) await button(/^(结果|Result)$/).tap()
    const before = narrow ? null : await scroll(raw())
    await field(/分类疑问|Question about this category/).tap()
    if (!narrow) {
      assert.ok(await scroll(results) > 0)
      assert.equal(await scroll(raw()), before)
    }
    await shot('last')
    await button(/故事身份|Story identity/).tap()
    await button(/展开指代注解|Read with references/).tap()
    const link = button('他【林渡】')
    await link.scrollIntoViewIfNeeded()
    const reading = page.getByRole('region', { name: /指代原文|Annotated source/ })
    const prior = await scroll(reading)
    assert.ok(prior > 0)
    await link.press('Enter')
    await button(/依据 1 林渡走来|Evidence 1 林渡走来/).tap()
    assert.equal(await page.getByRole('mark').textContent(), '林渡走来')
    await shot('evidence')
    await button(/返回注解|Back to reference/).tap()
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '他【林渡】')
    assert.equal(await scroll(reading), prior)
    await page.keyboard.press('Escape')
    await title().fill(key + ' v2')
    await back()
    await button(/暂时离开|Leave and keep draft/).tap()
    await title().waitFor({ state: 'hidden' })
    await edit()
    assert.equal(await title().inputValue(), key + ' v2')
    const first = page
    page = await context.newPage()
    await page.goto(url)
    await edit()
    await button(/接管编辑|Take over editing/).tap()
    await first.getByRole('button', { name: /接管编辑|Take over editing/ }).waitFor()
    assert.equal(await title().inputValue(), key + ' v2')
    await button(/版本历史|Version history/).tap()
    await button(/比较记录 #|Compare record #/).last().tap()
    assert.equal(await field(/当前 · 章节名称|Current · Chapter name/).inputValue(), key + ' v2')
    assert.equal(await field(/记录 · 章节名称|Record · Chapter name/).inputValue(), key)
    await shot('history')
    await button(/取消恢复|Cancel recovery/).tap()
    await button(/^(保存|Save)$/).tap()
    await page.getByText(/章节已保存|Chapter saved/).waitFor()
    await back()
    await title().waitFor({ state: 'hidden' })
    await button(new RegExp(key + ' v2 ·')).tap()
    assert.equal(await raw().inputValue(), source)
    await shot('reopened')
    // 清理本组合通过新建入口生成的章节，确保下一组合不会跨页。
    assert.ok((await page.request.delete(origin + '/api/v1/studio/chapters/' + chapter.id)).ok())
    console.log('PASS', key)
  } catch (error) {
    await shot('failure')
    console.log((await page.locator('body').innerText()).slice(-900))
    throw error
  } finally { await context.close() }
}
try {
  for (const [width, height] of sizes) {
    for (const theme of ['solid', 'mist']) {
      for (const language of ['en-US', 'zh-CN']) await check(width, height, theme, language)
    }
  }
} finally { await cleanup() }
