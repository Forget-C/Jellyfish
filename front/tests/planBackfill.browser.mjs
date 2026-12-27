import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-backfill-', port: 37216, apiPort: 38216,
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
  const scenes = [{ id: 'mill', location: '工厂', items: [{ id: 'dawn', kind: 'action', text: '墙边摆着一张木椅和花瓶' }] }]
  const script = { scenes }
  const chapter = await send(path, { structured_script: script }, 'PATCH')
  const detail = path + '/shooting-plans/' + crypto.randomUUID()
  const edit_token = crypto.randomUUID()
  const base = { edit_token, name: '空厂补漏', basis_version: chapter.basis_version }
  await send(detail, { ...base, revision: 0 }, 'PUT')
  for (const [index, picture] of ['墙边', '花瓶特写'].entries()) {
    const add_shot = { id: crypto.randomUUID(), item_ids: ['dawn'], intent: '空厂', technique: '固定全景', duration: 3, picture }
    await send(detail, { ...base, revision: index + 1, add_shot }, 'PUT')
  }
  await send(detail + '/editor', { edit_token, action: 'release' })
  const initial = await send(detail)
  const before = await send(controls)
  await page.goto(url + '&canvases=' + id)
  await click(base.name)
  await page.getByRole('button', { name: '核对本镜制作对象' }).last().click({ timeout: 6000 })
  const panel = page.getByRole('region', { name: '制作对象补查' })
  assert.equal(await panel.getByLabel('补查位置').inputValue(), 'dawn')
  for (const term of ['第 1 镜', '第 2 镜', '工厂', '缺图不阻断文字分镜']) assert.ok((await panel.innerText()).includes(term))
  await click('授权补查制作对象')
  await panel.getByLabel('选用木椅').check()
  await panel.getByLabel('拒绝花瓶').check()
  assert.deepEqual(await send(detail), initial)
  const receipt = page.waitForResponse(r => r.url().endsWith(new URL(detail).pathname) && r.request().method() === 'PUT')
  await click('保存核对决定')
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  assert.equal((await response.json()).data.requirements, null)
  await panel.getByText(/拒绝 · 花瓶/).waitFor()
  await click('返回画布列表')
  await click(base.name)
  await panel.getByText(/拒绝 · 花瓶/).waitFor()
  await panel.getByRole('button', { name: '返回第 2 镜' }).click()
  assert.ok(await page.evaluate(() => document.activeElement.innerText.includes('花瓶特写')))
  const after = await send(detail)
  assert.deepEqual(after.shots, initial.shots)
  assert.equal(after.production_objects.at(-1).name, '木椅')
  assert.equal(after.shared_looks, initial.shared_looks)
  const calls = await send(controls)
  assert.equal(calls.direction_calls.length, 2)
  assert.deepEqual(calls.media_calls, before.media_calls)
  console.log(id, after.id, after.object_reviews)
} finally { await cleanup() }
