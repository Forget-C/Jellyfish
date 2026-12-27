import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-constraints-', port: 37110, apiPort: 38110,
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
  const items = [{ id: 'knock', kind: 'action', text: '敲门三声' }, { id: 'turn', kind: 'action', text: '转身' }]
  await send(path, { structured_script: { scenes: [{ id: 'mill', location: '工厂', items }] } }, 'PATCH')
  const detail = path + '/shooting-plans/' + crypto.randomUUID()
  const edit_token = crypto.randomUUID()
  const base = { edit_token, name: '敲门', basis_version: (await send(path)).basis_version }
  const placements = [0, 1, 2].map(start => ({ ordinal: start + 1, position: '门外', start, duration: 1, replay: false }))
  await send(detail, { ...base, revision: 0, direction: { cues: { knock: { count: 3, after: '', placements } } } }, 'PUT')
  const shot = { id: crypto.randomUUID(), item_ids: ['knock'], duration: 3, intent: '等待', technique: '固定', sound: '敲击' }
  const plan = await send(detail, { ...base, revision: 1, add_shot: shot }, 'PUT')
  await send(detail + '/editor', { edit_token, action: 'release' })
  const before = await send(controls)
  await page.goto(url + '&canvases=' + id)
  await click('敲门')
  const region = page.getByRole('region', { name: '文字分镜' })
  const check = async () => {
    const results = region.getByRole('region', { name: '分镜规则核对' })
    const toggle = results.locator('summary')
    await toggle.waitFor({ timeout: 10000 })
    if (await results.locator('details').getAttribute('open') === null) await toggle.click()
    return results.innerText()
  }
  assert.match(await check(), /缺少承担镜头.*转身/)
  assert.match(await check(), /缺少第 1 次/)
  await region.getByRole('button', { name: '调整本镜落实' }).first().click()
  await region.getByLabel('镜内起点').fill('0')
  await region.getByLabel('本镜说明').fill('第一声敲门')
  const response = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('保存本镜决定')
  assert.deepEqual((await (await response).json()).data, await send(detail))
  await click('返回画布列表')
  await click('敲门')
  const reopened = await check()
  assert.doesNotMatch(reopened, /缺少第 1 次/)
  assert.match(reopened, /缺少第 2 次/)
  assert.match(reopened, /缺少第 3 次/)
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log(id, plan.id, (await send(detail)).revision)
} finally { await cleanup() }
