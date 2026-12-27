import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-original-', port: 37109, apiPort: 38109,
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
  for (const mixed of [false, true]) {
    const items = ['07','08'].map((shot_number, i) => ({ id: 's'+i, kind: 'action', text: i ? '工厂空无一人' : '清晨',
      attributes: { shot_number, duration: '4秒', camera: '近景', requirement: '保留晨雾' } }))
    if (mixed) items.splice(1, 0, { id: 'gap', kind: 'sound', text: '远处一声汽笛' })
    await send(path, { structured_script: { scenes: [{ id: 'mill', location: '工厂', items }] } }, 'PATCH')
    const detail = path + '/shooting-plans/' + crypto.randomUUID()
    const edit_token = crypto.randomUUID()
    const name = mixed ? '混合原稿' : '逐镜原稿'
    const initial = await send(detail, { edit_token, name, revision: 0, basis_version: (await send(path)).basis_version }, 'PUT')
    await send(detail + '/editor', { edit_token, action: 'release' })
    const before = await send(controls)
    await page.goto(url + '&canvases=' + id)
    await click(name)
    const region = page.getByRole('region', { name: '文字分镜' })
    const rows = region.getByRole('article')
    await region.waitFor()
    for (const number of ['08', '07']) {
      await region.getByRole('button', { name: '沿用原稿 '+number }).click({ timeout: 5000 })
      assert.equal(await region.getByLabel('预计秒数').inputValue(), '4')
      await region.getByLabel('创作意图', { exact: true }).fill('晨雾留白')
      await click('核对并保存镜头')
      await rows.getByText('原稿镜号 '+number, { exact: false }).first().waitFor({ timeout: 5000 })
    }
    const saved = await send(detail)
    assert.deepEqual(saved.shots.map(s => s.original_number), ['07','08'])
    assert.ok(saved.shots.every(s => s.technique.includes('保留晨雾')))
    if (mixed) {
      await region.getByText('建议补镜', { exact: false }).first().waitFor()
      assert.ok(saved.shots.every(s => !s.item_ids.includes('gap')))
    }
    await rows.first().getByRole('button', { name: '重做本镜' }).click()
    await region.getByLabel('预计秒数').fill('7')
    await region.getByRole('button', { name: '取消', exact: true }).click()
    await click('返回画布列表')
    await click(name)
    await rows.first().waitFor()
    assert.deepEqual(await send(detail), saved)
    assert.deepEqual(saved.structured_script, initial.structured_script)
    const after = await send(controls)
    for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
    console.log(id, initial.id, name, saved.revision)
    await click('返回画布列表')
  }
} finally { await cleanup() }
