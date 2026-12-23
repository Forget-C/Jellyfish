import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡看向周宁。老王在场。\n他看着他，扶住桌子。'
const identities = ['林渡', '周宁'].map(name => ({
  unit: 1, name, excerpt: name, attributes: { kind: 'person' }, reason: '人物',
}))
const references = [['他', 1, 0], ['他', 2, 1], ['扶住桌子', 1, 0]].map(([excerpt, occurrence, person]) => ({
  excerpt, occurrence, role: excerpt === '他' ? '代词' : '省略主语', reason: '承接前句',
  targets: occurrence === 2 ? [0, 1] : [person], evidence: ['林渡看向周宁'], certainty: occurrence === 2 ? '多候选' : '已确定',
}))
const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reference-reading-', port: 15132, apiPort: 18132,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const context = await browser.newContext()
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('两次代词')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  const labels = () => page.getByRole('region', { name: '指代原文' }).getByRole('button')
    .evaluateAll(items => items.map(item => item.getAttribute('aria-label')))
  assert.deepEqual(await labels(), ['他【林渡】', '他【多候选·林渡或周宁】', '扶住桌子【林渡】'])
  await button('他【林渡】').press('Escape')
  await button('待核对').click()
  const row = excerpt => page.locator('section.chapter-classification').filter({
    has: page.locator('blockquote').filter({ hasText: excerpt }),
  })
  const first = row('他 · 林渡')
  await first.getByText('查看依据与反证').click()
  await first.getByLabel('仅此处指向').selectOption({ label: '周宁' })
  const corrected = row('他 · 周宁')
  await corrected.getByLabel('补充解释').fill('由周宁先看')
  await corrected.getByText('重新开放').click()
  await page.locator('.ant-popconfirm').getByRole('button', { name: /取.*消/ }).click()
  const second = row('他 · 多候选')
  await second.getByText('查看依据与反证').click()
  await second.locator('summary').click()
  await second.getByLabel('排除林渡').check()
  const pending = row('他 · 有倾向')
  await pending.getByLabel('确定程度').selectOption({ label: '未知' })
  await row('他 · 未知').getByLabel('确定程度').selectOption({ label: '有意留白' })
  await row('他 · 有意留白').getByRole('button', { name: '暂缓' }).click()
  await button('继续核对').click()
  await button('故事身份').click()
  const editor = page.getByRole('textbox', { name: '章节原文', exact: true })
  await editor.focus()
  await editor.evaluate((el, i) => el.setSelectionRange(i, i + 2), raw.indexOf('老王'))
  await editor.press('Shift+ArrowLeft')
  await editor.press('Shift+ArrowRight')
  await button('以选段建立身份').click()
  await button('待核对').click()
  const action = row('扶住桌子 · 林渡')
  await action.getByText('查看依据与反证').click()
  await action.getByLabel('仅此处指向').selectOption({ label: '老王' })
  // 原人只读时提交不得写入，恢复资格后按原请求核实，不重做分析。
  const authorize = async read_only => {
    const changed = await page.request.post(api + '/test/runtime-controls', {
      data: { subject: ['default', 'admin'], read_only },
    })
    assert.ok(changed.ok())
  }
  await authorize(true)
  const denied = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const refusal = await denied
  assert.equal(refusal.status(), 403)
  const requested = refusal.request().postDataJSON()
  assert.equal((await page.request.get(studio + '/chapters/' + requested.id)).status(), 404)
  await authorize(false)
  await page.goto(url + '&newDraft=' + requested.id)
  await button('核实创建结果').click()
  await page.getByText('未查到创建回执，请重新创建。').waitFor()
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await created
  assert.equal(response.status(), 201, await response.text())
  const chapter = (await response.json()).data
  assert.equal(chapter.id, requested.id)
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  assert.equal(saved.source_explanations.length, 0)
  const refs = saved.source_identities.flatMap(item => item.references ?? []).sort((a, b) => a.start - b.start)
  assert.deepEqual(refs.map(ref => ref.start), [raw.indexOf('他'), raw.lastIndexOf('他'), raw.indexOf('扶')])
  const id = name => saved.source_identities.find(item => item.name === name).id
  assert.deepEqual(refs.map(ref => ref.targets), [[id('周宁')], [], [id('老王')]])
  assert.equal(refs[0].reason, '由周宁先看')
  assert.equal(refs[0].origin ?? '人工决定', '人工决定')
  assert.equal(refs[1].certainty, '有意留白')
  assert.deepEqual(refs[1].excluded, [id('林渡')])
  assert.equal(saved.understanding.references[0].reason, '承接前句')
  await page.goto(url)
  await button(/两次代词 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  assert.deepEqual(await labels(), ['他【周宁】', '他【有意留白】', '扶住桌子【老王】'])
  const submitted = response.request().postDataJSON()
  const reject = async data => {
    const invalid = await page.request.post(studio + '/chapters/identity-preview', { data })
    assert.equal(invalid.status(), 409, await invalid.text())
    assert.match(await invalid.text(), /草稿分析与当前章节内容不符/)
  }
  await reject({ ...submitted, raw_text: raw + '另一天。' })
  await reject({ ...submitted, source_identities: submitted.source_identities.map(item =>
    item.id === id('林渡') ? { ...item, name: '冒名' } : item) })
  await button('他【周宁】').press('Escape')
  await button('待核对').click()
  await corrected.getByText('查看依据与反证').click()
  const other = await context.newPage()
  await other.goto(url)
  await other.getByRole('button', { name: /两次代词 · 编辑章节/ }).click()
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  async function reviewAfterHandoff() {
    await button('故事理解').click()
    await button('待核对').click()
    if (!await corrected.getByLabel('补充解释').isVisible()) await corrected.getByText('查看依据与反证').click()
  }
  await reviewAfterHandoff()
  assert.ok(await corrected.getByLabel('仅此处指向').isDisabled())
  assert.ok(await corrected.getByLabel('补充解释').isDisabled())
  await button('接管编辑').click()
  await other.getByRole('button', { name: '接管编辑' }).waitFor()
  await other.close()
  await reviewAfterHandoff()
  await corrected.getByText('重新开放').click()
  await button('解除此处保护').click()
  await first.waitFor()
  await row('他 · 有意留白').waitFor()
  await row('扶住桌子 · 老王').waitFor()
  await button('编辑原文').click()
  assert.equal(await editor.inputValue(), raw)
  await button('原文一致性检查').waitFor()
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
} finally {
  await cleanup()
}
