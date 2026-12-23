import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '工程师扶起周宁。\n他跪了下来。\n他撑地的手一滑。'
const identities = ['工程师', '周宁'].map(name => ({
  unit: 1, name, excerpt: name, attributes: { kind: 'person' }, reason: '人物',
}))
const uncertain = !process.env.CHAIN_CERTAIN
const references = [
  uncertain ? { excerpt: '他', occurrence: 1, role: '主体', targets: [0, 1], certainty: '多候选',
    reason: '两人可能跪下', evidence: ['工程师扶起周宁', { excerpt: '周宁', occurrence: 1, purpose: '反证', condition: '若周宁先跪下' }] }
  : { excerpt: '他', occurrence: 1, role: '主体', targets: [0], certainty: '已确定',
    reason: '承接工程师的动作', evidence: ['工程师扶起周宁'] },
  { excerpt: '他撑地的手一滑', role: '主体', targets: [0], certainty: '已确定',
    reason: '承接跪下动作', evidence: [{ excerpt: '他', occurrence: 1 }] },
]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reference-reading-', port: 15127, apiPort: 18127,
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
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('注解链')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  const region = page.getByRole('region', { name: '指代原文' })
  assert.equal(await region.evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    return selection.toString()
  }), raw)
  const trace = async () => {
    await button(uncertain ? '他撑地的手一滑【有倾向·工程师】' : '他撑地的手一滑【工程师】').click()
    await button(uncertain ? '追溯注解 · 他【多候选·工程师或周宁】' : '追溯注解 · 他【工程师】').click()
    if (uncertain) {
      await page.getByText('两人可能跪下', { exact: true }).waitFor()
      await button('反证 · 周宁 · 若周宁先跪下').click()
      assert.equal(await page.locator('mark').innerText(), '周宁')
    } else {
      await page.getByText('承接工程师的动作', { exact: true }).waitFor()
    }
    await button('依据 1 工程师扶起周宁').click()
    assert.equal(await page.locator('mark').innerText(), '工程师扶起周宁')
    await button('返回上一步').click()
    await page.getByText('承接跪下动作', { exact: true }).waitFor()
    await button('返回注解').click()
  }
  await trace()
  await page.keyboard.press('Escape')
  await region.waitFor({ state: 'hidden' })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.understanding.references.map(row => row.start), [9, 16])
  assert.equal(saved.source_explanations.length, 0)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  await page.goto(url)
  await button(/注解链 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await trace()
} finally {
  await cleanup()
}
