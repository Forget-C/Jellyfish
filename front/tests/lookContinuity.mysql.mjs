import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'
import { recordLookTrace } from './recordLookTrace.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t24\w*$/)
const identities = [{ name: '林渡', unit: 1, excerpt: '车间里林渡', attributes: { kind: 'person' }, reason: '原文点名' }]
const references = [1, 2, 3, 4].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['车间里林渡'],
}))
const parts = [
  { excerpt: '现实中清晨，车间里林渡穿白衣。', kind: 'action', layer: '现实' },
  { excerpt: '林渡换上雨衣，右手受伤，正伸手。', kind: 'action' },
  { excerpt: '闪回，十年前林渡在码头。', kind: 'action', layer: '闪回', boundary: '时间变化' },
  { excerpt: '回到现实，林渡继续伸手。', kind: 'action', layer: '现实', boundary: '时间变化', continuity: [
    { source: 2, subject: '林渡', excerpt: '林渡换上雨衣，右手受伤', kind: '伤势' },
    { source: 2, subject: '林渡', excerpt: '林渡换上雨衣，右手受伤，正伸手', kind: '未完动作' },
  ] },
]
const raw = parts.map(row => row.excerpt).join('')
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'look-continuity-', port: 31224, apiPort: 31324,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: { parts } }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
const trace = recordLookTrace(device, output, true)
const page = await trace.device()
try {
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const title = '倒拍'
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw })
  const read = () => send(studio + '/chapters/' + id)
  await button('剧本').click()
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) {
    await analyzeChapter(page, { id, api, send }, label)
  }
  const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saving).ok())
  await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
  const before = await read()
  await open()
  if (await button('生成剧本').count() === 0) await button('剧本').click()
  await button('生成剧本').click()
  await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
  const { script_candidate: candidate } = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  assert.deepEqual(await read(), before)
  await button('应用到本机稿').click()
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  if ((await read()).structured_script.identity_basis.status === 'pending') {
    await open()
    await page.getByText('核对正式剧本与当前原文的身份依据').click()
    const confirmed = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
    await button('按剧本留存依据确认身份').click()
    assert.ok((await confirmed).ok())
  }
  const chapter = await read()
  const saved = chapter.structured_script
  console.log(title, id, candidate.conversion.task_id)
  const beforeView = await send(controls)
  const plans = studio + '/chapters/' + id + '/shooting-plans'
  await page.goto(url + '&canvases=' + id)
  await button('新建拍摄方案').click()
  const name = await page.getByRole('textbox', { name: '方案名称' }).inputValue()
  await page.getByRole('combobox', { name: '第 3 场拍摄顺序' }).selectOption('1')
  await page.getByText('方案已保存', { exact: true }).waitFor()
  const path = plans + '/' + (await send(plans))[0].id
  const verify = storyboardRequests(await trace.device()).send
  const plan = await verify(path)
  assert.equal(plan.production_objects.find(row => row.name === '林渡').uses.length, 4)
  const write = async action => {
    const pending = page.waitForResponse(r => r.url().endsWith(new URL(path).pathname) && r.request().method() === 'PUT')
    await action()
    const result = await pending
    assert.ok(result.ok(), await result.text())
    const receipt = (await result.json()).data
    assert.deepEqual(await verify(path), receipt)
    console.log('verified', receipt.id, receipt.revision)
    return receipt
  }
  const click = label => write(() => button(label).click())
  for (const [look, description] of [['常服', '短发白衣'], ['雨衣', '短发黑雨衣']]) {
    await button('林渡 · 新建形象').click({ timeout: 5000 })
    await page.getByLabel('形象名称').fill(look)
    await page.getByLabel('共同描述').fill(description)
    await click('保存形象')
  }
  const arrange = async (n, i, look, state) => {
    await button('安排第 ' + n + ' 场 · ' + i + ' · #1 林渡').click({ timeout: 5000 })
    await page.getByLabel('本次形象').selectOption({ label: look })
    await page.getByLabel('本次状态').fill(state)
    return click('保存参与安排')
  }
  await arrange(3, 1, '常服', '右手无伤')
  await arrange(1, 1, '常服', '淋雨皱眉')
  await arrange(2, 1, '常服', '童年微笑')
  const prepared = await arrange(1, 2, '雨衣', '右手包扎')
  assert.deepEqual(prepared.shared_looks.map(row => row.description).sort(), ['短发白衣', '短发黑雨衣'].sort())
  assert.equal(prepared.shooting_order[0], saved.scenes[2].id)
  const uses = result => result.production_objects.find(row => row.name === '林渡').uses
  const [first, injured, memory, later] = saved.scenes.flatMap(scene => scene.items.map(item => item.id))
  const at = (result, id) => uses(result).find(use => use.item_id === id)
  assert.notEqual(at(prepared, first).look_id, at(prepared, injured).look_id)
  assert.equal(at(prepared, first).look_id, at(prepared, later).look_id)
  assert.deepEqual([first, injured, memory, later].map(id => at(prepared, id).state),
    ['淋雨皱眉', '右手包扎', '童年微笑', '右手无伤'])
  await page.getByText('场记核对', { exact: true }).click()
  const record = page.getByRole('region', { name: '剧本承接' })
  const compare = record.getByRole('region', { name: '造型核对' }).first()
  assert.match(await compare.innerText({ timeout: 5000 }), /第 1 场 · 2.*雨衣.*右手包扎[\s\S]*第 3 场 · 1.*常服.*右手无伤/)
  assert.doesNotMatch(await record.innerText(), /淋雨皱眉|童年微笑|十年前/)
  await compare.scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/difference.png' })
  await record.getByText('记录实证或例外').first().click()
  await page.getByLabel('创作者处理').selectOption('exception')
  await page.getByLabel('处理理由').fill('主观视点保留差异')
  const accepted = await click('保存场记')
  assert.equal(accepted.direction.continuity[0].action, 'exception')
  await arrange(2, 1, '常服', '童年低头')
  assert.doesNotMatch(await record.innerText(), /处理依据已变化/)
  const changed = await arrange(1, 2, '雨衣', '右手缠红绷带')
  assert.deepEqual(changed.direction, accepted.direction)
  assert.deepEqual(changed.shared_looks, prepared.shared_looks)
  for (const id of [first, later]) assert.deepEqual(at(changed, id), at(prepared, id))
  assert.equal(at(changed, memory).state, '童年低头')
  assert.deepEqual(changed.structured_script, plan.structured_script)
  assert.deepEqual(changed.shooting_order, plan.shooting_order)
  await button('返回画布列表').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button(name).click()
  await page.getByText('场记核对', { exact: true }).click()
  await compare.scrollIntoViewIfNeeded()
  assert.match(await record.innerText(), /处理依据已变化[\s\S]*主观视点保留差异/)
  assert.equal((await record.innerText()).match(/处理依据已变化/g).length, 1)
  await page.screenshot({ path: output + '/review.png' })
  await record.getByText(/主观视点保留差异/).scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/exception.png' })
  assert.deepEqual(await verify(path), changed)
  const finalChapter = await verify(studio + '/chapters/' + id)
  for (const key of ['basis_version', 'structured_script', 'understanding', 'manual_decisions']) {
    assert.deepEqual(finalChapter[key], chapter[key])
  }
  const after = await send(controls)
  for (const key of ['analysis_calls', 'media_calls', 'direction_calls']) assert.deepEqual(after[key], beforeView[key])
} catch (error) {
  trace.log(['exception', error.stack])
  console.log(await page.locator('body').innerText())
  await page.screenshot({ path: output + '/error.png' })
  throw error
} finally {
  await Promise.all(trace.tasks)
  await cleanup()
}
