import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'


const mixed = process.argv.includes('--mixed')
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-draft-', port: mixed ? 37114 : 37111, apiPort: mixed ? 38114 : 38111,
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
  const scenes = [
    { id: 'mill', location: '工厂', items: [{ id: 'dawn', kind: 'action', text: raw }] },
    { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] },
  ]
  if (mixed) {
    scenes[0].items[0].attributes = { shot_number: '07' }
    scenes[0].items.push({ id: 'b', kind: 'action', text: '灯亮。' },
      { id: 'c', kind: 'action', text: '灯灭。', attributes: { shot_number: '08' } })
  }
  await send(path, { structured_script: { scenes } }, 'PATCH')
  const list = url + '&canvases=' + id
  await page.goto(list)
  await click('新建拍摄方案')
  await click('编辑摄影方向')
  await page.getByLabel('摄影场次').selectOption('mill')
  await page.getByLabel('本场摄影方向').fill('固定全景')
  const camera = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
  await click('采用摄影方向')
  assert.equal((await (await camera).json()).data.direction.camera.mill.text, '固定全景')
  await page.getByText('固定全景', { exact: false }).first().waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const initial = await send(detail)
  const before = await send(controls)
  const canvases = await send(studio + '/generation-canvases')
  const tasks = await send(api + '/api/v1/film/tasks')
  const preview = async () => {
    await page.getByLabel('本次工作第 1 场').check()
    await page.getByLabel('拟生成第 1 场').check()
    await page.getByLabel('仅查阅第 2 场').check()
    await click('预览分镜范围与费用')
  }
  await preview()
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  const approve = page.getByRole('button', { name: '授权生成本场分镜草案' })
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'), { timeout: 6000 })
  const [response] = await Promise.all([receipt, approve.click({ timeout: 4000 })])
  assert.ok(response.ok(), await response.text())
  const task = (await response.json()).data.task_id
  const progress = page.getByRole('region', { name: '设计进度' })
  const verify = async () => {
    await progress.getByText('分镜草案 · 待审', { exact: true }).waitFor({ timeout: 8000 })
    const text = await progress.innerText()
    for (const term of [task.slice(0, 8), '晨光下空厂', '远处一声汽笛', '固定全景留白', '以声衬静', raw]) {
      assert.ok(text.includes(term), term)
    }
    if (mixed) assert.ok(text.includes('灯亮。') && text.includes('灯灭。'))
    assert.deepEqual(await send(detail), initial)
  }
  await verify()
  await click('返回画布列表')
  await click(plan.name)
  await click('查看设计进度')
  await verify()
  await click('返回画布列表')
  await click('返回')
  await click('任务中心')
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  await page.getByRole('dialog', { name: '任务历史' }).getByRole('row').filter({ hasText: '生成分镜草案' }).first().getByText('查看', { exact: true }).click()
  await verify()
  await send(api + '/api/v1/llm/models/canvas-runtime-text', { capability_profile: { tool_results: false } }, 'PATCH')
  await page.reload()
  await verify()
  await preview()
  await page.getByText(/默认文本模型需支持文本输入输出/).waitFor({ timeout: 4000 })
  assert.ok(await approve.isDisabled())
  await click('手写一镜')
  await page.getByLabel('创作意图', { exact: true }).fill('手写仍可用')
  const after = await send(controls)
  assert.equal(after.direction_calls.length, mixed ? 6 : 2)
  assert.ok(!JSON.stringify(after.direction_calls).includes('车门打开'))
  assert.deepEqual(after.media_calls, before.media_calls)
  assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
  console.log(id, plan.id, task, 'draft remains pending, tools unavailable, manual enabled')
} finally { await cleanup() }
