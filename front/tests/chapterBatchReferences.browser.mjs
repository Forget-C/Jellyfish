import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-batch-references-', port: 15133, apiPort: 18133, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } })
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '林渡周宁。他看他，他问他，他答他。'
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'batch', index: 99, project_id: 'canvas-project', title: '问答', raw_text: raw,
    source_classifications: [{ id: 'body', start: 0, end: raw.length, excerpt: raw,
      category: '剧情正文', keep: ['故事身份'], exclude: ['分镜设计'] }],
    source_identities: [{ id: 'lin', name: '林渡', source: 'manual', mentioned_only: false,
      start: 0, end: 2, excerpt: '林渡', references: [5, 7, 9, 11, 13, 15].map(start => ({
        start, end: start + 1, excerpt: '他', origin: start === 7 ? '人工决定' : '模型推断',
        certainty: [5, 15].includes(start) ? '已确定' : '有倾向',
        evidence: start === 15 ? [{ start: 5, end: 6, excerpt: '他' }] : [],
        reason: '接上句', needs_review: start === 13,
      })) }, { id: 'zhou', name: '周宁', start: 2, end: 4, excerpt: '周宁', source: 'manual', mentioned_only: false }],
  } })
  assert.ok(created.ok(), await created.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/问答 · 编辑章节/).click()
  await button('故事理解').click()
  await button('待核对').click()
  const status = page.getByLabel('核对状态')
  await status.selectOption({ label: '不再适用' })
  const stale = page.getByRole('region', { name: '当前疑问' }).locator('summary')
  assert.equal(await stale.count(), 1)
  assert.match(await stale.innerText(), /14 · 依据失效/)
  await status.selectOption({ label: '全部疑问' })
  const row = n => page.locator('section.chapter-classification').filter({ has: button('第 ' + n + '–' + n + ' 字') })
  for (const n of [6, 8, 10, 12, 14]) {
    await row(n).getByText('查看依据与反证').click()
    if (n <= 10) await row(n).getByLabel('已核对此处').check()
  }
  assert.ok(await row(14).getByLabel('已核对此处').isDisabled())
  const target = page.getByLabel('批量指定指向')
  await target.selectOption('zhou')
  const preview = page.getByRole('group', { name: '批量核对' })
  await preview.getByText(/需要取舍/).waitFor()
  await preview.getByText(/不可处理/).waitFor()
  await preview.getByRole('button', { name: '逐项核对' }).press('Enter')
  assert.equal(await preview.getByRole('region', { name: /可处理/ }).count(), 1)
  await button('返回总览').press('Enter')
  for (const detail of await preview.getByText('查看明细').all()) await detail.click()
  assert.equal(await preview.getByRole('region', { name: /可处理/ }).count(), 2)
  await button('取消预览').click()
  assert.equal(await button('撤销指向调整').count(), 0)
  await target.selectOption('zhou')
  const other = await page.context().newPage()
  await other.goto(origin + '/projects/canvas-project?tab=chapters')
  await other.getByRole('button', { name: /问答 · 编辑章节/ }).click()
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  assert.equal(await button('提交批量调整').count(), 0)
  await button('接管编辑').click()
  await other.getByRole('button', { name: '接管编辑' }).waitFor()
  await other.close()
  await button('故事理解').click()
  await button('待核对').click()
  assert.ok(await button('确认已选位置').isDisabled())
  for (const n of [6, 8, 10, 12]) {
    await row(n).getByText('查看依据与反证').click()
    if (n <= 10) await row(n).getByLabel('已核对此处').check()
  }
  await button('排除已选指向').click()
  await preview.getByText(/联动影响/).filter({ visible: true }).waitFor()
  await button('提交批量调整').click()
  await row(16).getByText('他 · 有倾向·林渡').waitFor()
  await row(12).getByLabel('补充解释').fill('独立手改')
  await button('撤销指向调整').click()
  await row(16).getByText('他 · 林渡').waitFor()
  await row(6).getByText('他 · 林渡').waitFor({ timeout: 2000 })
  assert.equal(await row(12).getByLabel('补充解释').inputValue(), '独立手改')
  for (const n of [6, 8, 10]) await row(n).getByLabel('已核对此处').check()
  await target.selectOption('zhou')
  await button('提交批量调整').click()
  await page.getByText('第 6–6 字 · 周宁 · 人工决定', { exact: true }).waitFor()
  const subject = async (user, read_only = false) => {
    const response = await page.request.post(api + '/test/runtime-controls', { data: { subject: ['default', user], read_only } })
    assert.ok(response.ok())
  }
  const chapterUrl = studio + '/chapters/batch'
  const before = (await (await page.request.get(chapterUrl)).json()).data
  await subject('admin', true)
  const saving = () => page.waitForResponse(r => r.url().endsWith('/chapters/batch') && r.request().method() === 'PATCH')
  const denied = saving()
  await button('保存').click()
  assert.equal((await denied).status(), 403)
  assert.deepEqual((await (await page.request.get(chapterUrl)).json()).data, before)
  await page.getByText('项目只读，可复制自己的输入。').waitFor()
  await subject('admin')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('项目只读，可复制自己的输入。').waitFor({ state: 'hidden' })
  await button('核实保存结果').click()
  const accepted = saving()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = (await (await page.request.get(studio + '/chapters/batch')).json()).data
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.source_classifications[0].keep, ['故事身份'])
  assert.deepEqual(saved.source_classifications[0].exclude, ['分镜设计'])
  const refs = saved.source_identities.find(item => item.id === 'lin').references
  assert.deepEqual(refs.map(item => item.targets ?? ['lin']), [['zhou'], ['lin'], ['zhou'], ['lin'], ['lin'], ['lin']])
  assert.ok(refs.every(item => !item.excluded?.length))
  assert.equal(refs[3].reason, '独立手改')
  await subject('reader')
  assert.equal((await page.request.patch(chapterUrl, { data: (await accepted).request().postDataJSON() })).status(), 403)
  assert.deepEqual((await (await page.request.get(chapterUrl)).json()).data, saved)
} finally {
  await cleanup()
}
