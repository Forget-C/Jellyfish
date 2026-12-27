import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-shot-', port: 37102, apiPort: 38102,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: raw, reason: '没有具体人物' }] }) },
})
try {
  console.log(output)
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [{ id: 'mill', location: '工厂', items: [{ id: 'dawn', kind: 'action', text: raw }] }]
  await send(path, { structured_script: { scenes } }, 'PATCH')
  const list = url + '&canvases=' + id
  await page.goto(list)
  await click('新建拍摄方案')
  await click('编辑摄影方向')
  await page.getByLabel('摄影场次').selectOption('mill')
  await page.getByLabel('本场摄影方向').fill('固定全景')
  await click('采用摄影方向')
  await page.getByText('固定全景', { exact: false }).first().waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const initial = await send(detail)
  const before = await send(controls)
  const canvases = await send(studio + '/generation-canvases')
  const tasks = await send(api + '/api/v1/film/tasks')
  await click('手写一镜')
  await page.getByLabel('镜头剧本位置').selectOption('dawn')
  const fields = { 创作意图: '以远声衬出寂静', 画面: '清晨空厂', 声音: '远处一声汽笛', 拍法: '固定机位留白', 预计秒数: '4.5' }
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value)
  assert.deepEqual(await send(detail), initial)
  const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('保存镜头')
  const result = (await (await receipt).json()).data
  assert.deepEqual(result, await send(detail))
  assert.deepEqual(result.direction, initial.direction)
  assert.equal(result.shots.length, 1)
  assert.deepEqual(result.shots[0].item_ids, ['dawn'])
  await click('返回画布列表')
  await click(plan.name)
  const other = await device({ viewport: { width: 375, height: 768 } })
  await other.goto(list)
  await other.getByRole('button', { name: plan.name, exact: true }).click()
  for (const session of [page, other]) {
    const region = session.getByRole('region', { name: '文字分镜' })
    const text = await region.innerText()
    for (const word of [...Object.values(fields), raw, '固定全景']) assert.ok(text.includes(word), word)
    assert.ok(await region.evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  assert.deepEqual(await storyboardRequests(other, controls).send(detail), result)
  assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log(id, plan.id, result.shots[0].id, result.revision, 'manual save and two reads, no extra calls')
} finally { await cleanup() }
