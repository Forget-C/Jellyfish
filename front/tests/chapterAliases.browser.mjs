import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林先生扶住另一位林先生。\n小张叫前者林工。\n他看着刚才说话的人。'
const title = { unit: 1, excerpt: '林先生', occurrence: 1 }
const conditions = { speaker: '小张', relationship: '同事', time: '白天', place: '厂里', stage: '退休前' }
const first = { name: '林渡', attributes: { kind: 'person' }, unit: 1, excerpt: '林先生扶住', reason: '扶人者',
  aliases: [{ ...title, conditions }, { unit: 2, excerpt: '林工' }] }
const second = { ...first, excerpt: '另一位林先生', reason: '被扶者', aliases: [{ ...title, occurrence: 2 }] }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-aliases-', port: 15112, apiPort: 18112,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [first, second] }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 2').click({ timeout: 12000 })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const search = field('搜索姓名或称谓')
  await search.fill('林先生', { timeout: 4000 })
  const candidates = page.getByRole('dialog').last().getByRole('article')
  assert.equal(await candidates.count(), 2)
  assert.match(await candidates.first().innerText(), /林工/)
  await field('筛选适用条件').fill('小张')
  assert.equal(await candidates.count(), 1)
  assert.match(await candidates.first().innerText(), /说话人.*小张.*关系.*同事.*时间.*白天.*地点.*厂里.*剧情阶段.*退休前/)
  await field('筛选适用条件').clear()
  await search.fill('林工')
  assert.equal(await candidates.count(), 1)
  await page.getByText('仅供候选，当前位置所指待核对').waitFor()
  await search.fill('他')
  assert.equal(await candidates.count(), 0)
  await search.clear()
  await button('关闭清单').click()
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 1)
  assert.deepEqual(JSON.parse(controls.analysis_calls[0]).units.map(row => row.text), raw.split('\n'))
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  assert.equal(saved.source_identities.length, 0)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/初判短章 · 编辑章节/).click()
  await button('自动身份 2').click({ timeout: 5000 })
  await search.fill('林渡')
  assert.equal(await candidates.count(), 2)
  await button('关闭清单').click()
  await button('故事理解').click()
  await button('故事身份').click()
  const text = field('章节原文')
  const select = async (start, end) => {
    await text.focus()
    await text.evaluate((el, range) => el.setSelectionRange(...range), [start, end])
  }
  const name = field('故事身份名称')
  for (const start of [8, 0]) {
    await select(start, start + 3)
    await button('以选段建立身份').click()
    await name.first().fill('林渡')
    await button('选段加入称谓').first().click()
    await field('称谓适用条件').first().fill(start ? '家属' : '同事')
  }
  await select(18, 20)
  await button('选段加入称谓').first().click()
  await select(22, 23)
  assert.ok(await button('选段加入称谓').first().isDisabled())
  const path = studio + '/chapters/' + chapter.id
  const save = async () => {
    const response = page.waitForResponse(r => r.url().endsWith('/chapters/' + chapter.id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.equal((await response).status(), 200)
    await page.getByText('章节已保存').waitFor()
    return send(path)
  }
  const before = await save()
  await name.first().fill('林工程师')
  const after = await save()
  assert.equal(after.raw_text, raw)
  assert.deepEqual(after.source_identities, [{ ...before.source_identities[0], name: '林工程师' }, before.source_identities[1]])
  // 人工增补使全文覆盖待复核，原有自动身份及其称谓仍完整保留。
  assert.equal(saved.understanding.identity_reading.complete, true)
  assert.deepEqual(before.understanding.identity_reading, { ...saved.understanding.identity_reading, complete: false })
  assert.deepEqual(after.understanding.identity_reading, before.understanding.identity_reading)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/初判短章 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  const query = field('搜索名称或原文提及')
  await query.fill('林先生')
  assert.equal(await name.count(), 2)
  await field('筛选称谓条件').fill('同事')
  assert.equal(await name.inputValue(), '林工程师')
  await field('筛选称谓条件').clear()
  await query.fill('林工程师')
  assert.deepEqual(await page.locator('.chapter-classification strong').allTextContents().then(rows =>
    rows.filter(row => ['林先生', '林工'].includes(row))), ['林先生', '林工'])
} finally {
  await cleanup()
}
