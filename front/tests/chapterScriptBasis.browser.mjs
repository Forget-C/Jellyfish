import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '第12A场 车间 夜\n动作：林渡转身。\n林渡（低声）：还要 3.5 元。'
const identities = [{ name: '林渡', unit: 2, excerpt: '林渡转身', attributes: { kind: 'person' }, reason: '动作主体', aliases: [{ unit: 3, excerpt: '林渡', conditions: { place: '车间' } }] }]
const references = [1, 2].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡转身'],
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-basis-', port: 16753, apiPort: 17753,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const { send, headers } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click({ timeout: 4000 })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '车间', raw })
  const path = studio + '/chapters/' + id
  const save = async (name = '保存', chapter = id) => {
    const result = page.waitForResponse(r => r.url().endsWith('/chapters/' + chapter) && r.request().method() === 'PATCH')
    await click(name)
    const response = await result
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  await click('剧本')
  await click('生成剧本')
  for (const label of ['授权补查全文身份', '授权补查指代']) await analyzeChapter(page, { id, api, send }, label)
  await save()
  await open()
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  await click('应用到本机稿')
  const first = await save()
  await page.getByText('剧本身份待确认', { exact: true }).waitFor({ timeout: 3000 })
  assert.equal(first.structured_script.identity_basis.status, 'pending')
  const revised = raw + '\n动作：两位林渡同时进门。'
  await click('编辑原文')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(revised)
  await save()
  await open()
  await click('故事理解')
  await click('故事身份')
  if (!await button('拆分身份').count()) {
    await analyzeChapter(page, { id, api, send }, /更新全文身份|重新分析全文身份/)
    await save()
    await open()
    await click('故事理解')
    await click('故事身份')
  }
  await click('拆分身份')
  const modal = page.getByRole('dialog', { name: '拆分身份' })
  await modal.getByRole('checkbox', { name: /林渡/ }).first().check()
  await page.getByRole('textbox', { name: '调整理由' }).fill('同名的两人在车间')
  await click('预览影响')
  await click('确认到草稿')
  const split = await save()
  assert.deepEqual(split.understanding.identity_reading.identities.filter(row => !row.needs_review).map(row => row.name), ['林渡', '林渡'])
  await open()
  await click('故事理解')
  await click('故事身份')
  await click('确认本章')
  const boxes = page.getByRole('dialog', { name: '确认本章' }).getByRole('checkbox', { name: /身份.*林渡/ })
  await boxes.first().waitFor()
  assert.equal(await boxes.count(), 2)
  for (const box of await boxes.all()) await box.check()
  await click('确认所选到草稿')
  const requests = []
  page.on('request', r => { if (r.url().endsWith('/tasks') && r.method() === 'POST') requests.push(r.url()) })
  const b = await save()
  assert.equal(b.understanding.confirmations.filter(row => row.kind === 'identity').length, 2)
  assert.deepEqual(b.structured_script, first.structured_script)
  const records = await send(path + '/history')
  await click('剧本')
  await page.getByText('核对正式剧本与当前原文的身份依据').click()
  await page.getByText('剧本身份待确认', { exact: true }).waitFor()
  const reject = async (state, keys, status, extra = {}) => {
    const response = await page.request.patch(path, { headers: headers(), data: {
      expected_basis_version: state.basis_version, confirm_script_identities: keys, ...extra,
    } })
    assert.equal(response.status(), status, await response.text())
  }
  await reject(b, b.understanding.confirmations.map(row => row.key), 409)
  await reject(b, [], 422)
  await reject(b, first.structured_script.identity_basis.assignments.map(row => row.key), 422, { raw_text: raw })
  const result = await save('按剧本留存依据确认身份')
  assert.equal(result.structured_script.identity_basis.status, 'confirmed')
  assert.equal(result.structured_script.source_text, raw)
  assert.deepEqual(result.understanding, b.understanding)
  assert.equal(result.raw_text, revised)
  assert.deepEqual((await send(path + '/history')).slice(1), records)
  await page.reload()
  await page.getByText('剧本身份已确认', { exact: true }).first().waitFor()
  assert.deepEqual((await send(path)).structured_script, result.structured_script)
  assert.equal(await page.getByRole('combobox', { name: '对应对象', exact: true }).first().inputValue(),
    'person:' + first.structured_script.identity_basis.assignments[0].owner)
  await click('编辑原文')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(revised + '门关上了。')
  const later = await save()
  assert.deepEqual(later.structured_script, result.structured_script)
  const missing = await enterUnderstanding({ page, url, index: 2, title: '缺证', raw: '林渡离开。' })
  await click('剧本')
  await click('手动编写')
  await click('继续手写')
  await click('插入空场')
  await click('添加动作')
  await page.getByRole('textbox', { name: '动作', exact: true }).fill('林渡离开。')
  const manual = await save('保存', missing.id)
  assert.equal(manual.structured_script.identity_basis.status, 'missing')
  await page.getByText('剧本缺少有效的全文身份依据').waitFor()
  await page.getByText('核对正式剧本与当前原文的身份依据').click()
  assert.equal(await button('按剧本留存依据确认身份').count(), 0)
  const denied = await page.request.patch(studio + '/chapters/' + missing.id, { headers: headers(), data: {
    expected_basis_version: manual.basis_version, confirm_script_identities: first.structured_script.identity_basis.assignments.map(row => row.key),
  } })
  assert.equal(denied.status(), 409)
  assert.deepEqual(requests, [])
  console.log(id, records.length, missing.id)
} finally { await cleanup() }
