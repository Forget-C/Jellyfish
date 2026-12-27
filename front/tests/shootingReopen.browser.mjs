import assert from 'node:assert/strict'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { raw } from './chapter-single-fixture.mjs'

// 只重开 --journey 实际创建的隔离样本。resume 跳过建库并暂停后台领单。
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT && !process.env.CANVAS_BROWSER_DATABASE_URL)
await access(join(process.env.JELLYFISH_BROWSER_OUTPUT, 'browser.sqlite'))
const limited = process.argv.includes('--review')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-reopen-', port: 16868, apiPort: 17868,
  env: { PORTRAIT_CUTOVER: 'resume', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const [{ id }] = (await send(studio + '/chapters?project_id=canvas-project')).items
  const path = studio + '/chapters/' + id
  const chapter = await send(path)
  assert.equal(chapter.raw_text, raw)
  const plans = await send(path + '/shooting-plans')
  assert.equal(plans.length, 1)
  const detail = path + '/shooting-plans/' + plans[0].id
  const plan = await send(detail)
  assert.deepEqual(plan.structured_script, chapter.structured_script)
  const { scenes, conversion } = plan.structured_script
  assert.equal(conversion.events.length, limited ? 5 : 6)
  assert.equal(conversion.relations.length, 1)
  const scene = scenes[0]
  assert.deepEqual(plan.shooting_order, [scene.id])
  assert.deepEqual(scene.participants.map(p => p.name).sort(), ['工程师', '林渡', '眼镜', '阿旧'].sort())
  assert.equal(plan.direction.art[scene.id].text, '车间门框隔开内外，镜架边缘保留反光')
  assert.equal(plan.direction.camera[scene.id].text, '门侧中景，交接时保持双手同框')
  assert.deepEqual(scene.items.map(item => plan.direction.sound[item.id]?.layers),
    ['车间外微风', '袖口摩擦', '镜架轻响', '脚步渐远', '林渡近声澄清', limited ? undefined : '阿旧一侧只留环境声'])
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('row').filter({ hasText: '车间' }).getByRole('button', { name: '画布', exact: true }).click()
  await page.getByRole('button', { name: plan.name, exact: true }).click()
  await page.getByLabel('本次工作第 1 场').check()
  await page.getByLabel('拟交付第 1 场').check()
  const text = await page.getByRole('region', { name: '分镜交接' }).innerText()
  assert.match(text, limited ? /贴近阿旧，保持环境静默。/ : /以眼镜交接引导视线，保持克制的环境声。/)
  assert.match(text, limited ? /仍缺 · 声音.*阿旧没有听见/ : /视听设计可用.*阿旧没有听见/)
  await page.getByRole('button', { name: '返回画布列表' }).click()
  assert.deepEqual(await send(detail), plan)
  const received = await send(controls)
  assert.deepEqual(received.direction_calls ?? [], [])
  assert.deepEqual(received.media_calls, [])
  console.log(id, plan.id, plan.revision, text)
} finally { await cleanup() }
