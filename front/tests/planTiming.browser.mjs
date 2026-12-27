import { replay, verifyReplay } from './planReplay.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const merge = process.argv.includes('--merge')
const split = process.argv.includes('--split')
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-timing-', port: merge ? 37124 : split ? 37122 : 37107, apiPort: merge ? 38124 : split ? 38122 : 38107,
  ...(replay ? { port: 37172, apiPort: 38172 } : {}),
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
  const line = { id: 'line', kind: 'dialogue', text: '等我，别走。', attributes: { speaker: '林渡' } }
  await send(path, { structured_script: { scenes: [{ id: 'mill', location: '工厂', items: [line] }] } }, 'PATCH')
  const list = url + '&canvases=' + id
  const detail = path + '/shooting-plans/' + crypto.randomUUID()
  const edit_token = crypto.randomUUID()
  const initial = await send(detail, { edit_token, name: '等我', revision: 0, requirements: { timings: { "": { exact: 6 } } },
    basis_version: (await send(path)).basis_version }, 'PUT')
  await send(detail + '/editor', { edit_token, action: 'release' })
  const before = await send(controls)
  await page.goto(list)
  await click('等我')
  const region = page.getByRole('region', { name: '文字分镜' })
  const rows = region.getByRole('article')
  const save = async callback => {
    const [resp] = await Promise.all([page.waitForResponse(r => r.url().endsWith(initial.id) && r.request().method() === 'PUT'), callback()])
    assert.deepEqual((await resp.json()).data, await send(detail))
  }
  for (const [i, picture] of ['林渡开口', '阿旧回头', '空厂'].entries()) {
    await click('手写一镜')
    await region.getByLabel('镜头剧本位置').selectOption('line')
    await region.getByRole('button', { name: '安排对白', exact: true }).click({ timeout: 5000 })
    const fields = { 创作意图: '挽留', 画面: picture, 拍法: merge ? ['固定机位', '跟拍', '切'][i] : '切', 预计秒数: '2', 首字: String(i * 2 + 1),
      末字: String(i * 2 + 2), 持续秒数: '2' }
    for (const [label, value] of Object.entries(fields)) await region.getByLabel(label, { exact: true }).fill(value)
    await save(() => click('保存镜头'))
    await rows.nth(i).getByText('林渡 · ' + line.text.slice(i*2, i*2+2), { exact: true }).waitFor()
  }
  assert.equal(await region.getByRole('alert').count(), 0)
  await verifyReplay(page, '**/' + initial.id, 'PUT', body => {
    if (body.split_shot) return { ...body, split_shot: { ...body.split_shot, note: '改切点' } }
    if (body.merge_shots) return { ...body, merge_shots: { ...body.merge_shots, technique: '改拍法' } }
  })
  if (merge) {
    const prior = await send(detail)
    const start = () => rows.first().getByRole('button', { name: '与下一镜合并' }).click({ timeout: 5000 })
    await start()
    assert.equal(await region.getByRole('button', { name: '确认合镜' }).isDisabled(), true)
    await click('取消合镜')
    assert.deepEqual(prior, await send(detail))
    await start()
    await region.getByLabel('合镜拍法').fill('先固定，再跟拍')
    await save(() => click('确认合镜'))
    await click('返回画布列表')
    await click('等我')
    await rows.first().getByText('林渡 · 等我', { exact: true }).waitFor()
    await rows.first().getByText('林渡 · ，别', { exact: true }).waitFor()
    assert.match(await rows.first().innerText(), /先固定，再跟拍/)
    const result = await send(detail)
    assert.deepEqual(result.shot_merges[0].originals, prior.shots.slice(0, 2))
    assert.deepEqual(result.shots.slice(1), prior.shots.slice(2))
    assert.equal(await region.getByRole('alert').count(), 0)
  } else if (split) {
    const beforeCut = await send(detail)
    const start = () => rows.first().getByRole('button', { name: '拆镜', exact: true }).click({ timeout: 5000 })
    await start()
    await click('取消拆镜')
    assert.deepEqual(await send(detail), beforeCut)
    await start()
    await region.getByLabel('切点类型').selectOption('dialogue')
    await region.getByLabel('切点说明').fill('等字后切到手')
    await region.getByLabel('切点秒数').fill('1')
    await region.getByLabel('前镜末字').fill('1')
    await region.getByLabel('后镜画面').fill('手松开')
    await save(() => click('确认拆镜'))
    await click('返回画布列表')
    await click('等我')
    await rows.first().getByText('林渡 · 等', { exact: true }).waitFor()
    await rows.nth(1).getByText('林渡 · 我', { exact: true }).waitFor()
    assert.match(await rows.nth(1).innerText(), /手松开/)
    assert.match(await rows.first().innerText(), /等字后切到手/)
    const afterCut = await send(detail)
    assert.deepEqual(afterCut.shots.slice(2), beforeCut.shots.slice(1))
    assert.deepEqual(afterCut.shot_splits[0].original, beforeCut.shots[0])
    assert.equal(await region.getByRole('alert').count(), 0)
  } else {
    await save(() => rows.last().getByRole('button', { name: '上移' }).click())
    await click('返回画布列表')
    await click('等我')
    await rows.nth(1).getByText('对白断句').waitFor()
    await rows.nth(2).getByText('对白重复或错序').waitFor()
  }
  const current = await region.innerText()
  assert.match(current, /分镜预计合计 · 6 秒/)
  assert.match(current, /明确总时长 · 6 秒/)
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log(id, initial.id, (await send(detail)).revision)
} finally { await cleanup() }
