import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 与 sourceComparison 的越界路径共用同一组长段、重复对白和未授权尾句。
const long = '雨落在窗上。'.repeat(300)
const first = '旧站。灯已坏却发光。\n弃用车票。\n别走。\n' + long + '天亮了。'
const last = '他走到另一侧。'
const source = ['李哥好。', '', first, '站台。', '别走。', last, '她沉默。'].join('\n')
const repaired = source.replace('旧站', '新站').replace('却', '不再').replace('弃用车票。\n', '')
  .replace('天亮了。', '天亮。\n汽笛响。').replace(last, '他走到车尾。')
  .replace('她沉默。', '她开口。')
const issues = [first, last, '李哥好。', '她沉默。'].map((excerpt, i) => ({
  excerpt, issue_type: 'fact', classification: ['contradiction', 'ambiguity', 'optional', 'optional'][i],
  description: '核实' + excerpt, suggestion: '核实原意',
}))
const candidate = '李哥好。未用。'
const idea = '夜雨中的站台。'
const draft = source.replace('李哥好。', '你好啊。')
const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-source-layouts-', port: 16145, apiPort: 17145,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    idea: { candidate }, check: { has_issues: true, issues },
    repair: { optimized_script_text: repaired, change_summary: '修正两处' },
  }) },
})
console.log(output)
const controls = api + '/test/runtime-controls'
const entry = origin + '/projects/canvas-project?tab=chapters'
async function check(page, send, width, height, theme, language) {
  const key = [width + 'x' + height, theme, language].join('-')
  console.log('START', key)
  const calls = async () => (await send(controls)).source_calls ?? []
  const count = (await calls()).length
  const button = name => page.getByRole('button', { name, exact: true }).last()
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field(/^(章节原文|Chapter source)$/)
  const task = async (name, path) => {
    const pending = page.waitForResponse(r => r.url().endsWith('/text/' + path + '/tasks') && r.request().method() === 'POST')
    await button(name).tap()
    const response = await pending
    const id = (await response.json()).data.task_id
    return () => send(api + '/api/v1/film/tasks/' + id + '/result')
  }
  await page.setViewportSize({ width, height })
  await page.goto(entry)
  await button(/新建章节|Create chapter/).tap()
  await page.getByRole('radio', { name: /已有章节内容|Use existing chapter text/ }).check()
  await field(/^(章节名称|Chapter name)$/).fill(key + '夜雨中的站台'.repeat(8))
  await raw.fill(draft)
  assert.equal(await button(/生成候选稿|Generate candidate/).count(), 0)
  await page.getByRole('radio', { name: /从创意开始|Start with an idea/ }).check()
  await field(/^(最初创意|Initial idea)$/).fill(idea)
  const generated = await task(/生成候选稿|Generate candidate/, 'idea')
  assert.equal(await field(/^(候选稿|Candidate)$/).inputValue(), candidate)
  assert.equal((await generated()).result.candidate, candidate)
  await button(/核对候选稿|Review candidate/).tap()
  await button(/局部取用|Use a passage/).tap()
  for (const [name, action] of [[/候选选段|Candidate passage/, /选用此段|Use passage/], [/正文位置|Draft position/, /指定位置|Set destination/]]) {
    await field(name).focus()
    await page.keyboard.press('ControlOrMeta+Home')
    for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
    await button(action).tap()
  }
  await button(/预览局部取用|Preview selection/).tap()
  assert.equal(await field(/替换后正文|Text after replacement/).inputValue(), source)
  assert.equal(await raw.inputValue(), draft)
  await button(/应用选段|Apply passage/).tap()
  assert.equal(await raw.inputValue(), source)
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button(/创建并继续|Create and continue/).tap()
  await button(/确认创建|Confirm creation/).tap()
  const chapter = (await (await created).json()).data
  const url = studio + '/chapters/' + chapter.id
  assert.equal((await send(url)).raw_text, source)
  await page.goto(entry + '&edit=' + chapter.id)
  assert.equal(await raw.inputValue(), source)
  const notes = button(/解释（0）|Explanations \(0\)/)
  if (await notes.isVisible()) {
    await raw.press('ControlOrMeta+End')
    await raw.press('Shift+ArrowLeft')
    const selection = () => raw.evaluate(el => [el.selectionStart, el.selectionEnd, el.scrollTop])
    const before = await selection()
    await notes.tap()
    assert.ok(!await raw.isVisible())
    await button(/^(正\s*文|Chapter text)$/).press('Enter')
    assert.deepEqual(await selection(), before)
    assert.equal(await raw.inputValue(), source)
  }
  const checked = await task(/原文一致性检查|Source consistency check/, 'consistency-check')
  await button(/^(检查结果|Check results)$/).tap()
  assert.equal((await checked()).result.issues.length, issues.length)
  const report = page.getByRole('dialog', { name: /原文一致性检查结果|Source consistency results/ })
  for (const n of [1, 2]) {
    await report.getByRole('combobox', { name: new RegExp('问题' + n + '性质|Issue ' + n + ' type') }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(/原文异常，需要修复|Source issue requires correction/).last().click()
    await page.locator('.ant-select-dropdown:visible').first().waitFor({ state: 'hidden' })
  }
  const opinion = report.getByLabel(/问题2处理意见|Issue 2 resolution/)
  await opinion.fill('指车尾')
  const correction = await task(/生成修复建议|Generate correction/, 'optimization')
  const next = button(/下一处|Next change/)
  await next.waitFor()
  if (height === 384) await page.addStyleTag({ content: '[role=dialog] * { font-size: 18px !important }' })
  assert.deepEqual((await correction()).result, { rejection_reason: 'outside_selection', applicable: false })
  const left = report.getByLabel(/^(修改前|Before)$/)
  const right = report.getByLabel(/^(修改后|After)$/)
  assert.equal(await left.textContent(), source)
  assert.equal(await right.textContent(), repaired)
  assert.equal(await button(/应用修复稿|Apply correction/).count(), 0)
  await report.getByText(/修改超出所选范围|Changes outside the selected passages/).scrollIntoViewIfNeeded()
  const activate = target => theme === 'mist' ? target.press('Enter') : target.tap()
  const current = pane => pane.locator('mark[aria-current=true]')
  assert.match(await current(left).textContent(), /^旧/)
  const stops = await left.locator('mark').count()
  for (let i = 1; i < stops; i++) await activate(next)
  assert.equal(await current(right).textContent(), '开口')
  assert.match(await report.getByRole('status').innerText(), /越界|Out of scope/)
  for (const pane of [left, right]) {
    await current(pane).scrollIntoViewIfNeeded()
    assert.ok(await current(pane).evaluate(el => {
      const { x, y, width, height } = el.getClientRects()[0]
      return document.elementFromPoint(x + width / 2, y + height / 2) === el
    }))
  }
  if (width === 767) {
    await next.focus()
    await page.setViewportSize({ width: 1024, height: 440 })
    assert.ok(await next.evaluate(el => el === document.activeElement))
    assert.equal(await current(right).textContent(), '开口')
    await page.setViewportSize({ width, height })
  }
  const position = await right.evaluate(el => el.scrollTop)
  await activate(button(/返回报告|Back to report/))
  assert.equal(await opinion.inputValue(), '指车尾')
  assert.ok(await report.evaluate(el => el.contains(document.activeElement)))
  await activate(button(/查看修复预览|Preview corrections/))
  assert.equal(await current(right).textContent(), '开口')
  assert.equal(await right.evaluate(el => el.scrollTop), position)
  await report.getByRole('button', { name: /^(关\s*闭|Close)$/ }).last().tap()
  await report.waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), source)
  const manual = source + '手工续写。'
  await raw.fill(manual)
  const save = async () => {
    const saved = page.waitForResponse(r => r.url().endsWith('/studio/chapters/' + chapter.id) && r.request().method() === 'PATCH')
    await button(/^(保存|Save)$/).tap()
    assert.ok((await saved).ok())
  }
  await save()
  assert.equal((await send(url)).raw_text, manual)
  await button(/版本历史|Version history/).tap()
  await button(/比较记录 #|Compare record #/).tap()
  await button(/整条恢复到草稿|Restore entire record to draft/).tap()
  await page.locator('.chapter-editor-history').waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), source)
  assert.equal((await send(url)).raw_text, manual)
  await save()
  assert.deepEqual((await send(url + '/history')).map(item => item.raw_text), [source, manual, source])
  await page.reload()
  assert.equal(await raw.inputValue(), source)
  const received = (await calls()).slice(count)
  assert.equal(received.length, 3)
  assert.deepEqual(JSON.parse(received[0]), { idea, draft, suggestion: '' })
  assert.ok(received[1].includes(source) && received[2].includes(source) && received[2].includes('指车尾'))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  console.log('PASS', key)
}
const sizes = [
  [375, 768], [683, 384], [390, 844], [767, 800], [768, 800],
  [1024, 440], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
]
try {
  for (const theme of ['solid', 'mist']) for (const language of ['en-US', 'zh-CN']) {
    if (process.argv.includes('--smoke') && language !== 'zh-CN') continue
    const page = await device({ hasTouch: true })
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('jellyfish_language', language)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { language, theme })
    try {
      const { send } = storyboardRequests(page, controls)
      for (const [w, h] of sizes) {
        if (process.argv.includes('--smoke') && w !== (theme === 'solid' ? 375 : 767)) continue
        await check(page, send, w, h, theme, language)
      }
    } catch (error) {
      console.log((await page.locator('body').innerText()).slice(-700))
      throw error
    } finally { await page.close() }
  }
} finally { await cleanup() }
