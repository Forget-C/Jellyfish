import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const raw = '林渡看向林宁。林先生在场。\n他看着他，扶住桌子。'
const identities = ['林渡', '林宁'].map(name => ({
  unit: 1, name, excerpt: name, attributes: { kind: 'person' }, reason: '人物', aliases: [{ unit: 1, excerpt: '林先生', conditions: { place: '厅内' } }],
}))
const references = [['他', 1, 0], ['他', 2, 1], ['扶住桌子', 1, 0]].map(([excerpt, occurrence, person]) => ({
  excerpt, occurrence, role: excerpt === '他' ? '代词' : '省略主语', reason: '承接前句',
  targets: occurrence === 2 ? [0, 1] : [person], evidence: ['林渡看向林宁', ...(occurrence === 2 ? [{ excerpt: '林宁', occurrence: 1, purpose: '反证', condition: '如果他已离开' }] : [])], certainty: occurrence === 2 ? '多候选' : '已确定',
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reference-reading-', port: 15131, apiPort: 18131,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  page.setDefaultTimeout(12000)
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
  await button('展开指代注解').waitFor()
  await button('待核对').click()
  const queue = page.getByRole('region', { name: '当前疑问' })
  await queue.waitFor()
  assert.equal(await queue.locator('summary').count(), 1)
  await queue.locator('summary').click()
  await queue.getByRole('button', { name: '暂缓', exact: true }).click()
  await button('故事身份').click()
  await button('待核对').click()
  await queue.getByText(/暂缓 · 18/).waitFor({ timeout: 2500 })
  if (!await queue.getByRole('button', { name: '继续核对' }).isVisible()) await queue.locator('summary').click()
  await queue.getByRole('button', { name: '继续核对', exact: true }).click()
  await queue.getByRole('button', { name: '他', exact: true }).click()
  const input = page.locator('textarea[aria-label="章节原文"]')
  const selected = () => input.evaluate(el => [el.selectionStart, el.value.slice(el.selectionStart, el.selectionEnd)])
  assert.deepEqual(await selected(), [17, '他'])
  const counter = queue.getByRole('button', { name: /反证 · 林宁/ })
  await counter.press('Enter')
  assert.deepEqual(await selected(), [4, '林宁'])
  await button('返回判断').click()
  assert.deepEqual(await selected(), [17, '他'])
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('反证 · 林宁') && document.activeElement.tagName === 'BUTTON')
  await input.focus()
  await input.evaluate(el => el.setSelectionRange(14, 18))
  await page.getByRole('region', { name: '选段相关判断' }).getByText(/15 · 他 · 林渡/).waitFor()
  await button('自动身份 2').click()
  const search = page.getByLabel('搜索姓名或称谓')
  await search.fill('林先生')
  const articles = page.getByRole('dialog').last().getByRole('article')
  assert.equal(await articles.count(), 2)
  await articles.first().locator('summary').filter({ hasText: '逐处指代'}).click()
  await articles.first().getByRole('button', { name: /扶住桌子/ }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
    el.value.slice(el.selectionStart, el.selectionEnd) === '扶住桌子'))
  await button('返回判断').click()
  assert.equal(await search.inputValue(), '林先生')
  assert.deepEqual(await selected(), [14, '他看着他'])
  await button('关闭清单').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('结果').tap()
  const results = page.locator('.chapter-classifications')
  await counter.scrollIntoViewIfNeeded()
  const top = await results.evaluate(el => el.scrollTop)
  await counter.tap()
  assert.deepEqual(await selected(), [4, '林宁'])
  await button('返回判断').tap()
  await counter.waitFor()
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('反证 · 林宁') && document.activeElement.tagName === 'BUTTON')
  assert.deepEqual(await selected(), [14, '他看着他'])
  assert.equal(await results.evaluate(el => el.scrollTop), top)
  assert.equal(await input.inputValue(), raw)
  // 已有章的最后一处疑问与分类交叠，选中它应排到前面，且不丢失未保存分类。
  const existing = await page.request.post(studio + '/chapters', { data: {
    id: 'review-focus', index: 80, project_id: 'canvas-project', title: '优先核对', raw_text: raw,
    source_classifications: [{ id: 'line', start: 14, end: 18, excerpt: '他看着他', category: '剧情正文' }],
    source_identities: [{ id: 'lin', name: '林渡', source: 'manual', mentioned_only: false,
      start: 0, end: 2, excerpt: '林渡', references: [14, 17].map(start => ({
        start, end: start + 1, excerpt: '他', origin: '模型推断', certainty: '有倾向', reason: '是否承接前句',
      })) }],
  } })
  assert.ok(existing.ok(), await existing.text())
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(url)
  await button(/优先核对 · 编辑章节/).click()
  await button('故事理解').click()
  const scope = page.getByRole('textbox', { name: '适用范围' })
  await scope.fill('仍在修改')
  await input.focus()
  await input.evaluate(el => el.setSelectionRange(17, 18))
  await button(/核对选段.*18/).click({ timeout: 2500 })
  assert.equal(await queue.locator('details[open]').count(), 1)
  assert.ok(await queue.locator('summary').first().evaluate(el => el === document.activeElement))
  assert.match(await queue.locator('summary').first().innerText(), /影响当前选段 · 18/)
  const overlap = page.getByRole('region', { name: '选段相关判断' })
  await overlap.locator('summary').filter({ hasText: '他看着他' }).click()
  await overlap.getByRole('button', { name: '他看着他', exact: true }).click()
  assert.deepEqual(await selected(), [14, '他看着他'])
  await button('返回判断').click()
  assert.deepEqual(await selected(), [17, '他'])
  await button('内容分类').click()
  assert.equal(await scope.inputValue(), '仍在修改')
  await input.focus()
  await input.evaluate(el => el.setSelectionRange(17, 18))
  await button(/核对选段.*18/).click()
  await input.fill(raw.replace('他看着他', '他看着门'))
  await page.getByText(/请重新选择疑问/).waitFor({ timeout: 2500 })
  assert.ok(await input.evaluate(el => document.activeElement === el))
  assert.equal(await queue.locator('details[open]').count(), 0)
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 2)
} finally {
  await cleanup()
}
