import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-coverage-', port: 4943, apiPort: 8943, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/coverage/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const raw = '🌙雨。旧事。门开。风停。场记。'
  await send(studio + '/chapters', { id: 'coverage', project_id: project, title: '雨夜', index: 0, raw_text: raw })
  const scenes = [
    { id: 'rain', title: '雨', span: { start: 0, end: 3 }, selected: false },
    { id: 'door', title: '开门', span: { start: 6, end: 9 }, references: [{ start: 0, end: 3 }] },
    { id: 'wind', title: '风停', span: { start: 9, end: 12 } },
  ]
  await send(path + query, { revision: 0, stage: 'division', scenes,
    source_notes: [{ id: 'note', category: 'continuity', span: { start: 12, end: 15 } }],
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=coverage&draft=' + id)
  await button('定位未覆盖原文').click()
  await page.getByText('本批未选', { exact: true }).waitFor({ timeout: 3000 })
  await button('主动排除此段').click()
  await page.getByText('3 场 · 全部覆盖').waitFor()
  await page.getByLabel('键盘／触屏选择', { exact: true }).locator('xpath=ancestor::label').click()
  const input = page.getByLabel('键盘或触屏选择原文')
  await input.press('Meta+Home')
  for (let i = 0; i < 3; i++) await input.press('Shift+ArrowRight')
  await button('引用到场次').click()
  await page.getByRole('menuitem', { name: '风停' }).click()
  await button('引用原文 · 🌙雨。').nth(1).waitFor()
  await page.getByText('已保存', { exact: true }).waitFor()
  await button('确认划分').click()
  await button('查看场次 · 开门').waitFor()
  await page.reload()
  await button('场次划分').click()
  await button('引用原文 · 🌙雨。').nth(1).waitFor()
  await button('主动排除 · 旧事。').waitFor()
  await button('说明 1 条').click()
  await button('定位说明 1 原文').waitFor({ timeout: 2000 })
  const draft = await send(path + query)
  assert.equal(draft.raw_text, raw)
  assert.deepEqual(draft.scenes.map(s => s.span), scenes.map(s => s.span))
  assert.equal(draft.scenes[0].selected, false)
  assert.deepEqual(draft.scenes[2].references, [{ start: 0, end: 3 }])
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).model_invocations ?? 0, 0)
} finally {
  await cleanup()
}
