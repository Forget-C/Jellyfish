import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '蒙面人进门，他一直守在门边。林渡在屋内。来者没看清。另一个人是谁故意不说明。黑衣人是林渡，此时不能露脸。'
const identities = ['蒙面人', '林渡'].map(name => ({
  unit: 1, name, excerpt: name === '林渡' ? '林渡在屋内' : name, attributes: { kind: 'person' }, reason: '人物',
}))
const references = [
  { excerpt: '他', role: '主体', reason: '连续动作', targets: [0], evidence: ['蒙面人进门'], certainty: '已确定' },
  { excerpt: '来者', role: '主体', reason: '没看清', targets: [], candidates: [0, 1], evidence: ['来者没看清'], certainty: '未知' },
  { excerpt: '另一个人', role: '主体', reason: '原文留白', targets: [], origin: '原文明示', evidence: ['另一个人是谁故意不说明'], certainty: '有意留白' },
  { excerpt: '黑衣人', role: '主体', reason: '身份明确', targets: [1], concealed: true, evidence: ['黑衣人是林渡', '此时不能露脸'], certainty: '已确定' },
]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-disclosure-', port: 15128, apiPort: 18128,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('揭示限制')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  async function check() {
    await button('他【蒙面人】').waitFor()
    await button('来者【未知】').click()
    await page.getByText('没看清', { exact: true }).waitFor()
    await page.getByText('候选 · 蒙面人、林渡').waitFor()
    await button('返回注解').click()
    await button('另一个人【有意留白】').click()
    await button('依据 1 另一个人是谁故意不说明').click()
    await page.locator('mark').filter({ hasText: '另一个人是谁故意不说明' }).first().waitFor()
    await button('返回注解').click()
    await button('黑衣人【暂不揭示·林渡】').click()
    await button('依据 1 黑衣人是林渡').waitFor()
    await button('暂不揭示 · 依据 2 此时不能露脸').click()
    await page.locator('mark').filter({ hasText: '此时不能露脸' }).first().waitFor()
    await button('返回注解').click()
  }
  await check()
  await button('他【蒙面人】').press('Escape')
  await page.getByRole('region', { name: '指代原文' }).waitFor({ state: 'hidden' })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.understanding.references.map(row => row.start), references.map(ref => raw.indexOf(ref.excerpt)))
  assert.equal(saved.source_explanations.length, 0)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  await page.goto(url)
  await button(/揭示限制 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await check()
} finally {
  await cleanup()
}
