import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const long = process.argv.includes('--long')
const structure = process.argv.includes('--structure')
const flash = structure || process.argv.includes('--flash')
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-constraints-', port: structure ? 37125 : flash ? 37123 : 37110, apiPort: structure ? 38125 : flash ? 38123 : 38110,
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
  const items = [{ id: 'knock', kind: 'action', text: flash ? '窗边闪光一次' : '敲门三声' }, { id: 'turn', kind: 'action', text: '转身' }]
  await send(path, { structured_script: { scenes: [{ id: 'mill', location: '工厂', items }] } }, 'PATCH')
  const detail = path + '/shooting-plans/' + crypto.randomUUID()
  const edit_token = crypto.randomUUID()
  const base = { edit_token, name: '敲门', basis_version: (await send(path)).basis_version }
  const placements = flash ? [{ ordinal: 1, position: '窗边', start: 1, duration: 0.2, replay: false }] : [0, 1, 2].map(start => ({ ordinal: start + 1, position: '门外', start, duration: 1, replay: false }))
  await send(detail, { ...base, revision: 0, direction: { cues: { knock: { count: placements.length, after: '', placements } } } }, 'PUT')
  const shot = { id: crypto.randomUUID(), item_ids: ['knock'], duration: 3, intent: '等待', technique: '固定', sound: flash ? '风声' : '敲击' }
  let plan = await send(detail, { ...base, revision: 1, add_shot: shot }, 'PUT')
  if (long) {
    for (let i = 2; i <= 20; i++) {
      plan = await send(detail, { ...base, revision: plan.revision,
        add_shot: { ...shot, id: crypto.randomUUID(), intent: '门边等待' + i } }, 'PUT')
    }
    plan = await send(detail, { ...base, revision: plan.revision, move_shot: plan.shots[1].id, shot_position: 20 }, 'PUT')
  }
  await send(detail + '/editor', { edit_token, action: 'release' })
  const before = await send(controls)
  await page.goto(url + '&canvases=' + id)
  await click('敲门')
  const region = page.getByRole('region', { name: '文字分镜' })
  if (long) {
    await page.getByText('查看未交付成果', { exact: true }).click()
    const last = page.getByRole('region', { name: '未交付成果' }).getByRole('button', { name: '定位第 20 镜' })
    await last.click({ timeout: 3000 })
    await region.locator('article:focus').filter({ hasText: /门边等待2\D/ }).waitFor({ timeout: 3000 })
    await click('返回定位处')
    assert.ok(await last.evaluate(button => button === document.activeElement))
  }
  const check = async () => {
    const results = region.getByRole('region', { name: '分镜规则核对' })
    const toggle = results.locator('summary')
    await toggle.waitFor({ timeout: 10000 })
    if (await results.locator('details').getAttribute('open') === null) await toggle.click()
    return results.innerText()
  }
  assert.match(await check(), /缺少承担镜头.*转身/)
  assert.match(await check(), /缺少第 1 次/)
  const gap = region.locator('p').filter({ hasText: '缺少承担镜头' }).getByRole('button', { name: '定位剧本条目' })
  await gap.click({ timeout: 3000 })
  const context = region.getByRole('region', { name: '剧本位置' })
  assert.ok((await context.innerText({ timeout: 3000 })).includes(items[0].text))
  assert.equal(await context.locator('mark').innerText(), '转身')
  await context.getByRole('button', { name: '返回定位处' }).click()
  assert.ok(await gap.evaluate(button => button === document.activeElement))
  assert.deepEqual(await send(detail), plan)
  await region.getByRole('button', { name: '调整本镜落实' }).first().click()
  await region.getByLabel('镜内起点').fill(flash ? '1' : '0')
  await region.getByLabel('本镜说明').fill(flash ? '闪光仅一次' : '第一声敲门')
  const response = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('保存本镜决定')
  assert.deepEqual((await (await response).json()).data, await send(detail))
  await click('返回画布列表')
  await click('敲门')
  const reopened = await check()
  assert.doesNotMatch(reopened, /缺少第 1 次/)
  if (flash) {
    const commit = async name => {
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click(name)
      assert.deepEqual((await (await saved).json()).data, await send(detail))
    }
    await click('拆镜')
    await region.getByLabel('切点秒数').fill('1')
    await region.getByLabel('切点说明').fill('闪光时切')
    assert.match(await region.innerText(), /拆镜后落点待定/)
    await commit('确认拆镜')
    await click('返回画布列表')
    await click('敲门')
    assert.match(await check(), /拆镜后落点待定.*第 1 镜.*第 2 镜\s+窗边 · 闪光仅一次/)
    const beforeAssignment = await send(detail)
    const assign = () => region.getByRole('article').nth(1).getByRole('button', { name: '调整本镜落实' }).click()
    await assign()
    await region.getByRole('button', { name: /取\s*消$/, exact: true }).click()
    assert.deepEqual(await send(detail), beforeAssignment)
    if (structure) {
      await page.getByText('请求结构建议', { exact: true }).click()
      await page.getByLabel('建议起镜').selectOption(beforeAssignment.shots[0].id)
      await page.getByLabel('建议止镜').selectOption(beforeAssignment.shots[1].id)
      await click('授权一次结构建议')
      await page.getByText(/第 2 镜.*0.5 秒.*切到窗边/).first().waitFor({ timeout: 15000 })
      await click('暂不采用')
      assert.deepEqual(await send(detail), beforeAssignment)
      await click('重新查看建议')
      await commit('采用这条结构建议')
    } else {
      await assign()
      await region.getByLabel('本镜说明').fill('闪光在后镜')
      await commit('保存本镜决定')
    }
    assert.doesNotMatch(await check(), /拆镜后落点待定|缺少第 1 次/)
    const result = await send(detail)
    assert.deepEqual(result.shots.map(s => result.shot_designs[s.id][0].status), [null, 'here'])
  } else {
    assert.match(reopened, /缺少第 2 次/)
    assert.match(reopened, /缺少第 3 次/)
  }
  const after = await send(controls)
  if (structure) assert.equal(after.direction_calls.length, (before.direction_calls?.length ?? 0) + 2)
  else assert.deepEqual(after.direction_calls, before.direction_calls)
  for (const key of ['analysis_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log(id, plan.id, (await send(detail)).revision)
} finally { await cleanup() }
