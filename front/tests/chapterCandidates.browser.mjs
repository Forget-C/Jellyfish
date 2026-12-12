import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-candidate-', port: 4722, apiPort: 8722, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const cross = path + '/cross-scene-objects' + query
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const text = '甲组。小张。乙组。小王。老李。'
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: 6 } },
      { id: 'b', title: '乙组', predecessor_id: 'a', span: { start: 6, end: text.length } }] }, 'PUT')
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
  await extract(['a', 'b'])
  const review = await send(cross)
  await send(cross, { revision: review.revision, decisions: Object.fromEntries(review.items.slice(0, 2).map(row => [row.candidate.id,
    { task_id: row.task_id, story_id: row.candidate.id }])) })
  const initial = await read()
  const url = origin + '/projects/' + project + '?tab=chapters&canvases=costume&draft=' + id + '&step=configure'
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const open = async (p, name) => {
    await button(p, '查看场次 · 乙组').click()
    await p.getByRole('tab', { name: '待采用 1' }).click()
    await button(p, '查看' + name + '详情').click()
  }
  const generate = p => button(p, '生成分镜（2 场）')
  await page.goto(url)
  await button(page, '跨场对象').click()
  const response = page.waitForResponse(res => res.url().includes('/candidate-edits?'))
  await page.getByLabel('选择乙组 · 老李').check()
  assert.ok((await response).ok())
  await button(page, '本场对象').click()
  assert.ok(await generate(page).isEnabled())
  assert.equal(await page.getByText('有未采用修改', { exact: true }).count(), 0)
  assert.equal((await read()).revision, initial.revision)
  await button(page, '查看场次 · 乙组').click()
  await button(page, '管理本场对象').click()
  const checked = page.getByRole('checkbox', { name: '老李', exact: true })
  await checked.waitFor()
  assert.ok(await checked.isChecked())
  const removed = page.waitForResponse(res => res.url().includes('/candidate-edits?'))
  await checked.uncheck()
  assert.ok((await removed).ok())
  await button(page, '返回分镜配置').click()
  await button(page, '跨场对象').click()
  const choice = page.getByLabel('选择乙组 · 老李')
  await choice.waitFor()
  assert.ok(!await choice.isChecked())
  await choice.check()
  await page.getByLabel('乙组 · 老李的本场参考').click()
  await page.getByText('换装参考', { exact: true }).last().click()
  await button(page, '暂存候选修改').click()
  await button(page, '本场对象').click()
  await open(page, '老李')
  await page.getByRole('img', { name: '老李已选参考图' }).waitFor()
  const firstScene = button(page, '查看场次 · 甲组')
  const details = page.getByRole('region', { name: '对象详情' })
  assert.ok(await generate(page).isEnabled())
  await page.getByLabel('本场描述').fill('初稿风衣')
  assert.ok(await generate(page).isDisabled())
  assert.ok(await button(page, '批量提取对象').isDisabled())
  await firstScene.press('Enter')
  await button(page, '保存后继续').waitFor({ timeout: 3000 })
  await page.context().setOffline(true)
  await button(page, '保存后继续').click()
  await page.getByText(/未保存成功/).waitFor()
  await button(page, '继续编辑').click()
  await button(page, '继续编辑').waitFor({ state: 'hidden' })
  await page.context().setOffline(false)
  assert.equal(await page.getByLabel('本场描述').inputValue(), '初稿风衣')
  await firstScene.press('Enter')
  await button(page, '保存后继续').click()
  await details.waitFor({ state: 'hidden' })
  await firstScene.and(page.locator('[aria-current=true]')).waitFor()
  const savedDraft = await read()
  assert.deepEqual(savedDraft.contexts, initial.contexts)
  assert.equal(Object.values(savedDraft.candidate_edits.b.items)[0].description, '初稿风衣')
  await open(page, '老李')
  await page.getByLabel('本场描述').fill('暂存风衣')
  await button(page, '返回分镜配置').click()
  await button(page, '放弃修改').click()
  await details.waitFor({ state: 'hidden' })
  await open(page, '老李')
  await page.getByLabel('本场名称').fill('李师傅')
  await page.getByLabel('本场描述').fill('蓝色风衣')
  assert.ok(await generate(page).isDisabled())
  await page.getByLabel('老李的故事身份').click()
  await page.getByText('甲组 · 小张', { exact: true }).last().click()
  await page.getByLabel('老李的项目参考').click()
  await page.getByText('已有角色', { exact: true }).last().click()
  const images = studio + '/entities/character/object-browser-character/images'
  const image = images + '/' + (await send(images)).items[0].id
  await send(image, { file_id: 'costume-image' }, 'PATCH')
  await button(page, '暂存候选修改').click()
  await page.getByText('项目参考已变化，请核对最新图片后重试').waitFor()
  assert.equal(await page.getByLabel('本场描述').inputValue(), '蓝色风衣')
  await button(page, '暂存候选修改').click()
  await page.getByText('有未采用修改', { exact: true }).waitFor()
  assert.ok(await generate(page).isEnabled())
  const staged = await read()
  assert.deepEqual(staged.contexts, initial.contexts)
  assert.deepEqual(staged.waiting_scene_ids, initial.waiting_scene_ids)
  await send(api + '/test/runtime-controls', { pause_worker: true })
  await generate(page).click()
  await page.getByText('已授权等待', { exact: true }).first().waitFor()
  const queued = await read()
  assert.deepEqual(queued.waiting_scene_ids, ['b'])
  assert.deepEqual(queued.runs[0].context.objects, initial.contexts.a.objects)
  await button(page, '分镜配置').click()
  const other = await device()
  await other.goto(url)
  await button(other, '接管编辑').click()
  await button(page, '接管编辑').waitFor()
  await button(other, '跨场对象').click()
  const selected = other.getByLabel('选择乙组 · 李师傅')
  await selected.waitFor()
  assert.ok(await selected.isChecked())
  await button(other, '本场对象').click()
  await send(image, { file_id: 'object-browser-image' }, 'PATCH')
  await other.reload()
  await open(other, '李师傅')
  assert.equal(await other.getByLabel('本场描述').inputValue(), '蓝色风衣')
  await other.getByText('甲组 · 小张', { exact: true }).first().waitFor()
  await other.getByText('参考图已变化', { exact: true }).first().waitFor()
  await button(other, '移除关联').click()
  await button(other, '暂存候选修改').click()
  await other.getByText('有未采用修改', { exact: true }).waitFor()
  assert.deepEqual((await read()).waiting_scene_ids, ['b'])
  await button(page, '接管编辑').click()
  await button(other, '接管编辑').waitFor()
  await open(page, '李师傅')
  assert.equal(await button(page, '移除关联').count(), 0)
  await button(page, '确认采用').click()
  await button(page, '确认改稿').click()
  await page.getByRole('article', { name: '李师傅 · 已采用' }).waitFor()
  const final = await read()
  const confirmed = final.contexts.b.objects[1]
  assert.equal(confirmed.story_id, initial.contexts.a.objects[0].id)
  assert.equal(confirmed.description, '蓝色风衣')
  assert.equal(confirmed.asset_id, null)
  assert.deepEqual(final.candidate_edits, {})
  console.log('Candidate recovery passed')
} catch (error) {
  console.error(error, await page.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
