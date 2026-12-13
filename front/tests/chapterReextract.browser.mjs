import { objectMenu, reviewReferences } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reextract-', port: 4719, apiPort: 8719, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project', chapter = 'reextract', id = crypto.randomUUID()
  const text = '甲组。小张。老李。阿霞。'
  const path = studio + '/chapters/' + chapter + '/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const control = api + '/test/runtime-controls'
  const objects = path + '/objects' + query + '&scene_id=group'
  const cross = path + '/cross-scene-objects' + query
  const button = name => page.getByRole('button', { name, exact: true })
  const check = name => page.getByRole('checkbox', { name, exact: true })
  const edit = objectMenu(page)
  const update = button('更新对象')
  const adopt = button('确认采用')
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = (url, body, method = 'POST') => page.request.fetch(url, {
    method, data: body, headers: windowId ? { 'X-Storyboard-Window': windowId } : {},
  })
  const request = async (url, body, method = body ? 'POST' : 'GET') => {
    const response = await send(url, body, method)
    assert.ok(response.ok(), await response.text())
    const result = await response.json()
    return url === control ? result : result.data
  }
  const until = async (url, ready) => {
    for (let i = 0; i < 120; i++) {
      const data = await request(url)
      if (ready(data)) return data
      await delay(150)
    }
    assert.fail('等待任务超时 ' + url)
  }
  {
    const id = crypto.randomUUID()
    const path = studio + '/chapters/single/storyboard-drafts/' + id
    const text = '甲组。雨儿。红衣。'
    await request(studio + '/chapters', { id: 'single', project_id: project, index: 3, title: '本场', raw_text: text })
    await request(path + query, { revision: 0, stage: 'configure',
      source_version: createHash('sha256').update(text).digest('hex'),
      scenes: [{ id: 'only', title: '独立提取', selected: false, span: { start: 0, end: text.length } }] }, 'PUT')
    await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=single&draft=' + id)
    const panel = page.getByRole('region', { name: '对象参考', exact: true })
    const action = name => panel.getByRole('button', { name, exact: true })
    await request(control, { pause_worker: true, hold_reference_update: true })
    await action('提取对象').hover()
    const range = page.getByRole('navigation', { name: '场次范围' })
    const aligned = async () => {
      const box = await panel.boundingBox()
      const left = await range.boundingBox()
      assert.ok(Math.abs(left.y + left.height - box.y - box.height) <= 16, JSON.stringify({ box, left }))
    }
    await aligned()
    await panel.getByText('尚未提取对象，可添加对象或跳过').waitFor()
    await action('跳过对象参考').waitFor()
    const add = await action('添加对象').boundingBox()
    await action('提取对象').click()
    await action('排队中').waitFor()
    await aligned()
    await panel.getByText('正在提取对象，完成后可核对候选').waitFor()
    assert.deepEqual(await action('添加对象').boundingBox(), add)
    const cancel = page.getByRole('menuitem', { name: '取消提取' })
    await action('排队中').click()
    await cancel.click()
    await action('重新提取').waitFor()
    assert.equal((await request(path + query)).object_task_statuses.only, 'cancelled')
    await action('重新提取').click()
    await action('排队中').waitFor()
    await request(control, { pause_worker: false })
    await action('提取中').click()
    await cancel.waitFor()
    assert.equal((await request(path + query)).object_task_statuses.only, 'running')
    await cancel.click()
    await action('取消中').waitFor({ timeout: 5000 })
    assert.ok(await action('取消中').isDisabled())
    await page.reload()
    await action('取消中').waitFor()
    const other = await device()
    await other.goto(page.url())
    const cancelling = other.getByRole('region', { name: '对象参考' }).getByRole('button', { name: '取消中' })
    await cancelling.waitFor()
    assert.ok(await cancelling.isDisabled())
    await other.close()
    await request(control, { hold_reference_update: false, fail_object_text: text })
    await action('重新提取').click()
    await until(path + query, data => data.object_task_statuses.only === 'failed')
    await request(control, { fail_object_text: '' })
    await panel.getByText('对象提取失败，可重试或跳过').waitFor()
    await action('跳过对象参考').waitFor()
    await aligned()
    await action('重试提取').click()
    await panel.getByText('待采用 2').waitFor()
    const toast = page.getByText('独立提取 · 对象提取完成', { exact: true })
    assert.equal(await toast.count(), 1)
    await aligned()
    const pick = panel.getByLabel('选择红衣')
    await pick.uncheck()
    await request(control, { hold_reference_update: true })
    await action('重新提取').click()
    await action('重新提取中').waitFor()
    assert.ok(await pick.isDisabled())
    await action('重新提取中').click()
    await cancel.click()
    await request(control, { hold_reference_update: false })
    await action('重新提取').waitFor()
    await page.reload()
    assert.equal(await pick.isChecked(), false)
    assert.equal(await toast.count(), 0)
    assert.equal((await request(path + query)).scenes[0].selected, false)
    await action('确认采用').click()
    const adopted = panel.getByRole('tab', { name: '已采用 1' })
    await adopted.click()
    await request(control, { hold_reference_update: true })
    await action('重新提取').click()
    await action('重新提取中').waitFor()
    await action('查看雨儿详情').click()
    const field = page.getByRole('textbox', { name: '本场描述' })
    await field.fill('保持本场输入')
    const top = (await field.boundingBox()).y
    const refreshed = page.waitForResponse(async response => response.url().includes('/single/storyboard-drafts/') &&
      response.request().method() === 'GET' && response.ok() &&
      (await response.json()).data?.object_task_statuses?.only === 'succeeded')
    await request(control, { hold_reference_update: false })
    await refreshed
    await field.and(page.locator(':focus')).waitFor()
    assert.equal(await field.inputValue(), '保持本场输入')
    assert.equal((await field.boundingBox()).y, top)
    await button('保存本场对象').click()
    await panel.getByRole('tab', { name: '已采用 1', selected: true }).waitFor()
  }
  const generate = button('生成分镜（1 场）')
  const batch = button('批量提取对象')
  {
    const id = crypto.randomUUID()
    const path = studio + '/chapters/empty/storyboard-drafts/' + id
    const text = '甲组。'
    await request(studio + '/chapters', { id: 'empty', project_id: project, index: 1, title: '空镜', raw_text: text })
    await request(path + query, { revision: 0, name: '空镜', stage: 'configure',
      source_version: createHash('sha256').update(text).digest('hex'),
      scenes: [{ id: 'group', title: '空镜', span: { start: 0, end: text.length } }] }, 'PUT')
    await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=empty&draft=' + id)
    await generate.waitFor()
    await batch.click()
    await button('提取所选（1 场）').click()
    const empty = await until(path + query, data => data.object_task_statuses.group === 'succeeded')
    assert.equal(empty.blocked_scenes.group, undefined)
    assert.ok(!empty.contexts.group?.skipped_objects)
    await page.getByText('未识别到对象，可直接生成分镜').waitFor()
    await button('重新提取').waitFor()
    await batch.click()
    await button('重新提取（1 场）').waitFor()
    await page.getByRole('dialog', { name: '批量提取对象' }).getByRole('button', { name: /取.*消/ }).click()
    await generate.click()
    const result = await until(path + query, data => data.runs[0]?.status === 'succeeded')
    assert.deepEqual(result.runs[0].context.objects, [])
  }
  await request(studio + '/chapters', { id: chapter, project_id: project, index: 0, title: '合影', raw_text: text })
  await request(path + query, { revision: 0, name: '重提', stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'group', title: '甲组', span: { start: 0, end: text.length } }] }, 'PUT')
  const blocked = async reason => {
    await button('处理受阻（1 场）').waitFor()
    assert.equal(await generate.count(), 0)
    const draft = await request(path + query)
    assert.equal(draft.blocked_scenes.group, reason)
    const response = await send(path + '/generate' + query, { revision: draft.revision, scene_id: 'group' })
    assert.equal(response.status(), 422, await response.text())
    assert.deepEqual((await request(path + query)).runs, [])
  }
  await request(control, { group_members: ['小张', '老李'], fail_object_text: text, hold_reference_update: true })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + id)
  await batch.click()
  await button('提取所选（1 场）').click()
  await until(control, data => data.group_waiting)
  await blocked('正在提取对象，请等待或跳过对象参考')
  await request(control, { hold_reference_update: false })
  const retry = button('重试提取 · 甲组')
  await retry.waitFor()
  await blocked('对象提取失败，请重试或跳过对象参考')
  await reviewReferences(page)
  await button('跳过对象参考').waitFor()
  await button('返回分镜配置').click()
  await request(control, { fail_object_text: '' })
  await retry.click()
  await page.getByRole('navigation', { name: '场次范围' }).getByText('待采用').waitFor()
  await blocked('请核对对象参考，或明确跳过')
  await reviewReferences(page)
  await check('老李').uncheck()
  await page.getByLabel('小张的项目参考').click()
  await page.getByText('已有角色', { exact: true }).click()
  await adopt.click()
  await edit.waitFor()
  const images = studio + '/entities/character/object-browser-character/images'
  await request(images + '/' + (await request(images)).items[0].id, { file_id: 'costume-image' }, 'PATCH')
  await page.reload()
  await blocked('请更新失效的对象参考')
  await reviewReferences(page)
  await button('更新参考图').click()
  await adopt.click()
  await generate.waitFor()
  assert.equal((await request(path + query)).contexts.group.objects[0].image_file_id, 'costume-image')
  const scope = page.getByText('本次生成仅使用已采用对象', { exact: true })
  assert.equal(await scope.count(), 0)
  const first = await request(objects)
  const [old] = first.candidates
  const decision = (revision, candidate, task_id) => ({ revision,
    decisions: { [candidate.id]: { task_id, story_id: candidate.id } } })
  const hold = async () => {
    await request(control, { hold_reference_update: true, group_members: ['小张', '阿霞'] })
    await update.click()
    await until(control, data => data.group_waiting)
    await button('提取中').waitFor()
    const current = await request(objects)
    assert.deepEqual(current.candidates, [old])
    assert.equal(current.candidate_task_id, first.task_id)
    assert.notEqual(current.task_id, first.task_id)
    assert.ok(await check('老李').isDisabled())
    return current.task_id
  }
  await reviewReferences(page)
  await hold()
  const before = await request(path + query)
  assert.equal(before.blocked_scenes.group, undefined)
  const stale = decision(before.revision, old, first.task_id)
  assert.equal((await send(cross, stale)).status(), 409)
  assert.equal((await send(path + '/context' + query, { revision: before.revision, scene_id: 'group',
    object_action: 'adopt', object_task: first.task_id, choices: { [old.id]: null } }, 'PUT')).status(), 409)
  await button('改选已采用参考').click()
  await page.getByLabel('小张的项目参考').click()
  await page.getByText('换装参考', { exact: true }).click()
  await request(control, { fail_object_text: text, hold_reference_update: false })
  await until(objects, data => data.status === 'failed')
  await update.waitFor()
  await adopt.click()
  await edit.waitFor()
  const edited = await request(path + query)
  assert.equal(edited.contexts.group.objects[0].asset_id, 'costume-character')
  assert.equal(edited.contexts.group.objects[0].image_file_id, 'costume-image')
  assert.equal(await scope.count(), 0)
  await reviewReferences(page)
  await adopt.waitFor()
  assert.ok(!await check('老李').isChecked())
  await button('返回分镜配置').click()
  await generate.click()
  const generated = await until(path + query, data => data.runs[0]?.status === 'succeeded')
  assert.deepEqual(generated.runs[0].context.objects, edited.contexts.group.objects)
  await button('分镜配置').click()
  await reviewReferences(page)
  await request(control, { fail_object_text: '' })
  const cancelled = await hold()
  const response = page.waitForResponse(r => r.url().includes('/' + cancelled + '/cancel'))
  await button('取消提取').click()
  assert.ok((await response).ok())
  await request(control, { hold_reference_update: false })
  await until(control, data => !data.group_waiting)
  const restored = await until(objects, data => data.status === 'cancelled')
  assert.equal(restored.candidate_task_id, first.task_id)
  await adopt.waitFor()
  assert.ok(!await check('老李').isChecked())
  const success = await hold()
  await request(control, { hold_reference_update: false, group_description: '重提服装' })
  const latest = await until(objects, data => data.status === 'succeeded' && data.task_id === success)
  await check('阿霞').waitFor()
  assert.equal(await check('老李').count(), 0)
  assert.ok(!await check('小张').isChecked())
  const current = await request(path + query)
  assert.deepEqual(current.contexts.group.objects, edited.contexts.group.objects)
  assert.equal(current.runs[0].task_id, generated.runs[0].task_id)
  assert.equal((await send(cross, decision(current.revision, old, first.task_id))).status(), 409)
  const body = decision(current.revision, latest.candidates.find(item => item.name === '阿霞'), success)
  const results = await Promise.all([send(cross, body), send(cross, body)])
  assert.deepEqual(results.map(result => result.status()).sort(), [200, 409])
  const saved = (await request(path + query)).contexts.group.objects
  assert.deepEqual(saved.map(item => item.name), ['小张', '阿霞'])
  assert.deepEqual(saved[0], edited.contexts.group.objects[0])
  await page.reload()
  await button('放弃候选').click()
  await button('保存对象参考').click()
  await edit.waitFor()
  await request(control, { fail_object_text: text })
  await reviewReferences(page)
  await update.click()
  const discarded = await until(objects, data => data.status === 'failed')
  assert.deepEqual(discarded.candidates, [])
  assert.deepEqual((await request(path + query)).contexts.group.objects, saved)
  console.log('Chapter re-extraction passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
