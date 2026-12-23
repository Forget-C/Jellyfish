import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-manual-classifications-', port: 15102, apiPort: 18102,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const text = '🌙 雪夜\n\n镜01｜近景｜4秒\n黑衣人是林渡，此时不能露脸。\n镜01｜近景｜4秒\n旧桥已断。\n接上场  湿衣\n下集揭晓\n待补台词\n第3版'
  const select = async excerpt => {
    await raw.focus()
    await raw.evaluate((el, value) => {
      const start = el.value.indexOf(value)
      el.setSelectionRange(start, start + value.length)
    }, excerpt)
  }
  const writes = []
  page.on('request', req => {
    if (req.url().includes('/api/') && req.method() === 'POST') writes.push(new URL(req.url()).pathname)
  })
  await page.goto(url)
  await button(/新建章节/).click()
  await field('章节名称').fill('雪夜')
  await raw.fill(text)
  await select('黑衣人是林渡')
  await button('选段添加解释').click()
  await field('解释1内容').fill('暂不揭示真实身份')
  await button('确认此解释').click()
  await button(/^(原文理解|故事理解)$/).click()
  await button('内容分类').click()
  await select('待补台词')
  await button('分类所选原文').click()
  await field('适用范围').fill('本场')
  assert.equal(await field('适用范围').inputValue(), '本场')
  await button('待核对').click()
  assert.equal(await field('分类疑问').count(), 0)
  await button('内容分类').click()
  const row = excerpt => page.locator('section').filter({
    has: page.getByRole('blockquote').filter({ hasText: new RegExp('^' + excerpt + '$') }),
  }).last()
  const choose = async (card, label, value) => {
    await card.getByRole('combobox', { name: label, exact: true }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(value, { exact: true }).last().click()
    await card.getByRole('blockquote').click()
  }
  const whole = '黑衣人是林渡，此时不能露脸'
  const records = [
    ['镜01｜近景｜4秒', '剧本结构', '原稿首镜', '场次划分'],
    [whole, '剧情正文', '本场', '故事身份'],
    [whole, '拍摄要求', '本镜', '分镜设计'],
    ['黑衣人是林渡', '剧情正文', '本章', '故事身份'],
    ['林渡，此时不能露脸', '拍摄要求', '揭晓前', '分镜设计'],
    ['旧桥已断。', '背景设定', '全章', '对象提取'],
    ['接上场  湿衣', '连续性说明', '上场至本场', '连续性'],
    ['下集揭晓', '跨集说明', '下集', '连续性'],
    ['第3版', '文档信息', '本稿'],
  ]
  for (const [excerpt, category, scope, use] of records) {
    await select(excerpt)
    await button('分类所选原文').click()
    const card = row(excerpt)
    await choose(card, '内容类别', category)
    await card.getByLabel('适用范围').fill(scope)
    if (use) await choose(card, '保留用途', use)
  }
  const note = '是场记还是对白？'
  await row('接上场  湿衣').getByLabel('分类疑问').fill(note)
  await button('待核对').click()
  assert.equal(await field('分类疑问').inputValue(), note)
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await page.reload()
  await button(/新建章节/).click()
  await button(/续写 · 雪夜/).click()
  assert.equal(await raw.inputValue(), text)
  await button('内容分类').click()
  assert.equal(await row('接上场  湿衣').getByLabel('分类疑问').inputValue(), note)
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const { data } = await (await created).json()
  const endpoint = studio + '/chapters/' + data.id
  const chapter = await send(endpoint)
  assert.equal(chapter.raw_text, text)
  assert.equal(chapter.source_classifications.length, 10)
  for (const [excerpt, category, scope, use] of [...records, ['待补台词', '待定事项', '本场']]) {
    const match = chapter.source_classifications.find(item => item.excerpt === excerpt && item.category === category)
    assert.equal(match.scope, scope)
    assert.equal(match.start, [...text.slice(0, text.indexOf(excerpt))].length)
    assert.deepEqual(match.keep, use ? [use] : [])
  }
  await page.goto(url)
  await button(/雪夜 · 编辑章节/).click()
  await button(/^(原文理解|故事理解)$/).click()
  await button('内容分类').click()
  assert.equal(await row('旧桥已断。').getByLabel('适用范围').inputValue(), '全章')
  await button('待核对').click()
  assert.equal(await field('分类疑问').inputValue(), note)
  assert.equal(await page.getByRole('blockquote').filter({ hasText: '接上场  湿衣' }).textContent(), '接上场  湿衣')
  await button('内容分类').click()
  await choose(row('旧桥已断。'), '内容类别', '剧情正文')
  await row('黑衣人是林渡').getByRole('button', { name: '移除分类' }).click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = await send(endpoint)
  assert.equal(saved.raw_text, text)
  assert.ok(!saved.condensed_text)
  assert.equal(saved.sequence_count, 0)
  assert.equal(saved.canvas_count, 0)
  assert.equal(saved.source_explanations[0].text, '暂不揭示真实身份')
  assert.deepEqual(saved.source_explanations, chapter.source_explanations)
  assert.deepEqual(saved.source_classifications, chapter.source_classifications
    .filter(item => item.excerpt !== '黑衣人是林渡')
    .map(item => item.excerpt === '旧桥已断。' ? { ...item, category: '剧情正文' } : item))
  assert.deepEqual(writes, ['/api/v1/studio/chapters'])
} finally {
  await cleanup()
}
