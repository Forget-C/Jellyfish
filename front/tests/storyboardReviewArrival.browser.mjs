import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-review-arrival-', port: 4812, apiPort: 8812, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const cross = path + '/cross-scene-objects' + query
  const control = api + '/test/runtime-controls'
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const text = '阿青离场。甲组。小张。乙组。小张。'
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'c', title: '离场', span: { start: 0, end: 5 } },
      { id: 'a', title: '甲组', span: { start: 5, end: 11 } },
      { id: 'b', title: '乙组', span: { start: 11, end: text.length } }] }, 'PUT')
  const extract = async targets => {
    const state = await read()
    await send(path + '/object-batch' + query, { revision: state.revision, request_id: crypto.randomUUID(),
      targets: Object.fromEntries(targets.map(key => [key, state.object_task_ids?.[key] ?? null])) })
    for (let i = 0; i < 100; i++) {
      const current = await read()
      if (targets.every(key => current.object_task_statuses[key] === 'succeeded' &&
        current.object_task_ids[key] !== state.object_task_ids?.[key])) return current
      await delay(150)
    }
    assert.fail('等待对象提取超时')
  }
  await send(control, { group_members: ['小张'] })
  await extract(['a', 'b'])
  const review = await send(cross)
  await send(cross, { revision: review.revision, decisions: Object.fromEntries(review.items.map(row => [row.candidate.id,
    { task_id: row.task_id, story_id: review.items[0].candidate.id, asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }])) })
  await send(control, { group_description: '蓝色外套' })
  const state = await extract(['a', 'b'])
  await send(control, { pause_worker: true })
  await send(path + '/object-batch' + query, { revision: state.revision, request_id: crypto.randomUUID(), targets: { c: null } })
  const button = name => page.getByRole('button', { name, exact: true })
  const detail = page.getByRole('region', { name: '对象详情' })
  const input = detail.getByRole('textbox', { name: '本场描述' })
  await page.setViewportSize({ width: 1280, height: 550 })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=costume&draft=' + id + '&step=configure')
  await button('全场对象管理').click()
  await button('展开成员').or(button('收起成员')).waitFor()
  if (await button('展开成员').isVisible()) await button('展开成员').click()
  await button('定位甲组 · 小张').click()
  const keep = page.getByRole('radio', { name: '保留当前描述' })
  await keep.check()
  await button('定位乙组 · 小张').click()
  await page.getByRole('radio', { name: '自定义描述' }).check()
  await input.fill('乙组手写蓝色外套')
  await input.press('ArrowLeft')
  const position = () => input.evaluate(node => ({
    focus: document.activeElement === node, cursor: node.selectionStart,
    value: node.value, y: Math.round(node.getBoundingClientRect().top),
  }))
  await input.evaluate(node => node.scrollIntoView({ block: 'center' }))
  const before = await position()
  assert.ok(before.focus)
  const sequence = async () => (await send(cross)).items.map(row => row.scene_id)
  assert.deepEqual(await sequence(), ['a', 'b'])
  await send(control, { pause_worker: false })
  await page.getByText('阿青', { exact: true }).first().waitFor()
  assert.deepEqual(await sequence(), ['c', 'a', 'b'])
  assert.deepEqual(await position(), before)
  await detail.getByRole("button", { name: "小张", exact: true }).click()
  await detail.waitFor({ state: "hidden" })
  await button('定位甲组 · 小张').click()
  assert.ok(await keep.isChecked())
  await button('定位乙组 · 小张').click()
  assert.equal(await input.inputValue(), before.value)
  assert.equal((await position()).y, before.y)
  const other = await device()
  let owner
  other.on('request', request => { owner = request.headers()['x-storyboard-window'] || owner })
  await other.goto(page.url())
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  await button('核对未保存输入').click()
  await page.getByText(/乙组手写蓝色外套/).last().waitFor()
  await button('核对未保存输入').click()
  assert.ok(owner && owner !== windowId)
  windowId = owner
  const latest = await extract(['b'])
  assert.equal(latest.object_task_ids.a, state.object_task_ids.a)
  assert.deepEqual(latest.contexts, state.contexts)
  await button('接管编辑').click()
  await button('接管编辑').waitFor({ state: 'hidden' })
  await other.close()
  await button('定位乙组 · 小张').click()
  assert.notEqual(await input.inputValue(), before.value)
  assert.deepEqual((await read()).contexts, state.contexts)
  console.log('Object review position passed')
} catch (error) {
  console.error(error, await page.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
