import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-review-', port: 49430, apiPort: 49431, env: {
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [{
      excerpt: '林渡走来，他坐下，他笑了。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡', clues: [
        { kind: '误认', quote: '林渡走来', condition: '可能认错人' },
      ] }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '有倾向',
        evidence: ['林渡走来'], reason: '动作延续' },
        { excerpt: '他', role: '动作主体', targets: [1], certainty: '有倾向',
          evidence: ['林渡走来'], reason: '延续前文' }],
    }] }),
  },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'review', index: 98, project_id: 'canvas-project', title: '雨夜', raw_text: '林渡。他看他。',
    source_identities: [{ id: 'lin', name: '林渡', source: 'manual', mentioned_only: false,
      start: 0, end: 2, excerpt: '林渡', references: [3, 5].map(start => ({
        start, end: start + 1, excerpt: '他', origin: '模型推断', certainty: '有倾向', reason: '沿用上句',
      })) }],
  } })
  assert.ok(created.ok(), await created.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /雨夜 · 编辑章节/ }).click()
  await button('故事理解').click()
  await button('待核对').click()
  await button('查看依据与反证').last().click({ timeout: 5000 })
  await page.getByRole('checkbox', { name: '已核对此处' }).check()
  await button('确认已选位置').click()
  await button('取消预览').click()
  await button('故事身份').click()
  await button('待核对').click()
  assert.equal(await page.getByRole('checkbox', { name: '已核对此处', checked: true }).count(), 1)
  await button('确认已选位置').click()
  await button('提交批量调整').click({ timeout: 2500 })
  await button('撤销指向调整').click({ timeout: 2500 })
  assert.equal(await page.getByText(/^未处理 · 模型推断/).count(), 2)
  assert.equal(await button('撤销指向调整').count(), 0)
  await page.getByRole('checkbox', { name: '已核对此处' }).check()
  await button('确认已选位置').click()
  await button('提交批量调整').click({ timeout: 2500 })
  const reason = page.getByRole('textbox', { name: '补充解释', exact: true })
  await reason.fill('后续手改')
  await button('撤销指向调整').click()
  await page.getByText('后续修改涉及身份或指向，已保留当前决定。请逐项纠正。').waitFor({ timeout: 2500 })
  assert.equal(await reason.inputValue(), '后续手改')
  await page.reload()
  await button('故事理解').click()
  await button('待核对').click()
  await page.getByText(/^已确定 · 人工决定/).waitFor()
  await page.getByLabel('核对状态').selectOption({ label: '已解决' })
  const resolved = page.getByRole('region', { name: '已解决' })
  assert.equal(await resolved.locator('summary').count(), 1)
  assert.match(await resolved.locator('summary').innerText(), /6 · 他.*后续手改/)
  assert.equal(await button('撤销指向调整').count(), 0)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const chapter = (await (await page.request.get(studio + '/chapters/review')).json()).data
  const refs = chapter.source_identities[0].references
  assert.equal(refs[0].certainty, '有倾向')
  assert.equal(refs[0].origin, '模型推断')
  assert.equal(refs[1].certainty ?? '已确定', '已确定')
  assert.equal(refs[1].origin ?? '人工决定', '人工决定')

  const second = await page.request.post(studio + '/chapters', { data: {
    id: 'analysis-review', index: 99, project_id: 'canvas-project', title: '早晨', raw_text: '林渡走来，他坐下，他笑了。',
  } })
  assert.ok(second.ok(), await second.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /早晨 · 编辑章节/ }).click()
  await button('分析原文').click()
  await page.getByText('理解尚未保存').last().waitFor()
  await button('故事理解').click()
  await button('待核对').click()
  await button('查看依据与反证').last().click({ timeout: 5000 })
  await page.getByText(/可能认错人/).first().waitFor()
  await page.getByRole('checkbox', { name: '已核对此处' }).check()
  await button('确认已选位置').click()
  await button('提交批量调整').click({ timeout: 2500 })
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = (await (await page.request.get(studio + '/chapters/analysis-review')).json()).data
  assert.equal(saved.source_identities[0].references[0].excerpt, '他')
  assert.ok(saved.understanding.references.some(ref => ref.start === 5 && !ref.needs_review))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /早晨 · 编辑章节/ }).click()
  await button('故事理解').click()
  await button('待核对').click()
  await button('查看依据与反证').last().click()
  await button('暂缓').click()
  await button('继续核对').click()
  await button('重新开放').click()
  await button('解除此处保护').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const reopened = (await (await page.request.get(studio + '/chapters/analysis-review')).json()).data
  assert.equal(reopened.source_identities[0].references?.length ?? 0, 0)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /雨夜 · 编辑章节/ }).click()
  await button('故事理解').click()
  await button('待核对').click()
  await button('查看依据与反证').first().click()
  await page.getByRole('checkbox', { name: '已核对此处' }).check()
  await button('排除已选指向').click({ timeout: 3000 })
  await button('提交批量调整').click({ timeout: 2500 })
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const excluded = (await (await page.request.get(studio + '/chapters/review')).json()).data.source_identities[0]
  assert.deepEqual(excluded.references[0].excluded, ['lin'])
  assert.equal(excluded.references[1].excluded?.length ?? 0, 0)

  const third = await page.request.post(studio + '/chapters', { data: {
    id: 'undo-review', index: 100, project_id: 'canvas-project', title: '傍晚', raw_text: '林渡走来，他坐下，他笑了。',
  } })
  assert.ok(third.ok(), await third.text())
  let analyses = 0
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/analysis/')) analyses++
  })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /傍晚 · 编辑章节/ }).click()
  await button('分析原文').click()
  await page.getByText('理解尚未保存').last().waitFor()
  await button('故事理解').click()
  await button('撤销分析结果').click({ timeout: 3000 })
  await page.getByText('选中原文中的词句后添加分类，同一处可多次选择。').waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const undone = (await (await page.request.get(studio + '/chapters/undo-review')).json()).data
  assert.deepEqual(undone.source_classifications, [])
  assert.ok(!undone.understanding?.analyzed)
  assert.equal(analyses, 1)
} finally {
  await cleanup()
}
