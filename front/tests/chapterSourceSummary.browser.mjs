import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const first = '林渡戴面具，接过钥匙。'
const bridge = '制服男走近。窗边人是制服男。窗边人正是林渡。'
const second = '镜中人不是林渡。'
const classifications = [
  { excerpt: first, category: '剧情正文', features: [{ anchor: '提及', quote: '林渡', kind: '外观', detail: '戴面具',
    purpose: '辨认', story_time: '夜里', layer: '现实', duration: '阶段性', exception: '进门后摘下' }],
    events: [{ action: '交接钥匙', story_time: '夜里', layer: '现实', nature: '实际发生', audience: '面具人接钥匙',
      restriction: '进门前不露脸', participants: [{ name: '林渡', role: '接收者' }, { name: '钥匙', role: '物品' }],
      relations: [{ subject: '林渡', kind: '持有', target: '钥匙', status: '成立' }] }] },
  { excerpt: bridge, category: '剧情正文', mentions: [
    { excerpt: '制服男', name: '制服男', kind: '描述', target: '窗边人',
      clues: [{ kind: '直接', condition: '后文点明', quote: '窗边人是制服男。' }] },
    { excerpt: '窗边人', name: '窗边人', kind: '描述', target: 'i1',
      clues: [{ kind: '直接', condition: '明示身份', quote: '窗边人正是林渡。' }] },
  ] },
  { excerpt: second, category: '剧情正文', mentions: [{ excerpt: '镜中人', name: '镜中人', kind: '描述', target: 'i1',
    clues: [{ kind: '明确不同', condition: '两人同时出现', quote: second }] }] },
]
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-summary-', port: 5618, apiPort: 9618, env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'summary', index: 98, project_id: 'canvas-project', title: '面具', raw_text: first + bridge + second,
    source_identities: [{ id: 'lin', name: '林渡', excerpt: '林渡', start: 0, end: 2, source: 'manual', mentioned_only: false }],
  } })
  assert.ok(created.ok(), await created.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /面具 · 编辑章节/ }).click()
  await button('分析原文').click()
  await page.getByText('理解尚未保存').waitFor()
  await button('故事理解').click()
  await button('故事身份').click()
  const summary = page.locator('details').filter({ hasText: '戴面具' }).first()
  await summary.getByText('林渡 · 制服男 · 窗边人').waitFor()
  await summary.locator('summary').first().click()
  await summary.getByRole('button', { name: '窗边人是制服男。', exact: true }).waitFor()
  for (const value of ['进门后摘下', '交接钥匙', '进门前不露脸', '林渡 · 持有 · 钥匙', '两人同时出现']) {
    await summary.getByText(value, { exact: false }).first().waitFor()
  }
  await summary.getByRole('button', { name: second }).click()
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  assert.equal(await raw.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), second)
  await page.setViewportSize({ width: 390, height: 844 })
  await button('结果').click()
  assert.ok(await summary.evaluate(el => el.scrollWidth <= el.clientWidth))
  await summary.getByRole('button', { name: first }).first().click()
  assert.equal(await raw.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), first)
  await page.setViewportSize({ width: 1440, height: 900 })
  await raw.fill(first + bridge.replace('窗边人正是林渡', '窗边人走进大厅') + second)
  await page.getByText('改稿影响', { exact: true }).waitFor({ timeout: 4000 })
  await page.getByText('改稿影响', { exact: true }).click()
  await page.getByText('所依赖的窗边人归属失效，身份待定', { exact: false }).first().waitFor()
  assert.equal((await (await page.request.get(studio + '/chapters/summary')).json()).data.raw_text, first + bridge + second)
  await raw.fill(first + bridge + second)
  await summary.getByText('林渡 · 制服男 · 窗边人').waitFor()
} finally {
  await cleanup()
}
