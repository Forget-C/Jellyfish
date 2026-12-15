import { chooseMemberReference, selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-object-text-', port: 4713, apiPort: 8713, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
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
  const text = '甲组。小张。乙组。小张。老李。阿青离场。'
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: 6 } },
      { id: 'b', title: '乙组', span: { start: 6, end: 15 } },
      { id: 'c', title: '离场', predecessor_id: 'b', continuity_text: '延续乙组的造型', span: { start: 15, end: text.length } }] }, 'PUT')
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
  const initial = await read()
  const noted = await send(path + '/context' + query, { revision: initial.revision, scene_id: 'b',
    note: '替身必须出镜', shooting_notes: [{ id: 'shared', choice: 'adopt', text: '全程低机位' }] }, 'PUT')
  await send(path + '/video-model' + query, { revision: noted.revision, scene_id: 'b', model_id: 'story-video-model' }, 'PUT')
  const repeated = await extract(['b'])
  assert.equal(repeated.object_review_states.b, 'reviewed')
  assert.deepEqual((await send(path + '/objects' + query + '&scene_id=b')).candidates, [])
  const resource = () => send(studio + '/entities/character/object-browser-character')
  const originalResource = await resource()
  const button = name => page.getByRole('button', { name, exact: true })
  const card = name => page.getByRole('article', { name, exact: true })
  const detail = page.getByRole('region', { name: '对象详情' })
  const name = detail.getByRole('textbox', { name: '本场名称' })
  const description = detail.getByRole('textbox', { name: '本场描述' })
  await page.goto(origin + '/projects/' + project + '?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('查看场次 · 乙组').click()
  const open = async label => card(label).getByRole('button', { name: '编辑' }).click()
  await open('小张 · 已确认')
  assert.equal(await name.inputValue(), '小张')
  assert.equal(await description.inputValue(), '乙组服装')
  await name.fill('   ')
  await detail.getByText('请填写本场名称').waitFor()
  await name.fill('小张替身')
  await description.fill('暗红外套')
  await button('返回对象列表').click()
  await card('小张替身 · 已确认').waitFor()
  const changed = await read()
  const original = initial.contexts.b.objects[0]
  assert.deepEqual(changed.contexts.b.objects[0], { ...original, name: '小张替身', description: '暗红外套' })
  assert.deepEqual(changed.contexts.a, initial.contexts.a)
  assert.deepEqual(await resource(), originalResource)
  assert.equal(changed.object_review_states.b, 'reviewed')
  const invalid = await page.request.put(path + '/context' + query, {
    headers: { 'X-Storyboard-Window': windowId },
    data: { revision: changed.revision, scene_id: 'b', scope: 'object', object_id: original.id,
      object_name: '   ', object_action: 'refresh', choices: { [original.id]: null } },
  })
  assert.equal(invalid.status(), 422)
  const update = async value => {
    await send(control, { group_members: ['小张', '老李'], group_description: value })
    await extract(['b'])
    await page.reload()
    await page.getByRole('tab', { name: '待确认 1 · 有更新 1' }).click()
    await card('小张 · 待确认').getByText('有更新').waitFor()
    const overview = await send(cross)
    const row = overview.items.find(item => item.candidate.id === original.id)
    assert.equal(row.reason_code, 'updated')
    const headers = { 'X-Storyboard-Window': windowId }
    const staged = await page.request.put(path + '/candidate-edits' + query, { headers, data: {
      revision: overview.revision, changes: { b: { task_id: row.task_id, items: {
        [original.id]: { story_id: original.id, description: '不能提前脱离身份' },
      } } },
    } })
    assert.equal(staged.status(), 409)
    assert.deepEqual(await send(cross), overview)
    const bulk = await page.request.post(cross, { headers, data: { revision: overview.revision,
      decisions: { [original.id]: { task_id: row.task_id, story_id: row.story_id } } } })
    assert.equal(bulk.status(), 409)
    const local = await page.request.put(path + '/context' + query, { headers, data: {
      revision: overview.revision, scene_id: 'b', scope: 'references', object_action: 'adopt',
      object_task: row.task_id, choices: { [original.id]: null },
    } })
    assert.equal(local.status(), 409)
    const images = studio + '/entities/character/object-browser-character/images'
    const image = images + '/' + (await send(images)).items[0].id
    if (value === '蓝色外套') await send(image, { file_id: 'costume-image' }, 'PATCH')
    await button('全场对象管理').click()
    await button('已确认 2/3').waitFor({ timeout: 3500 })
    await selectObjectGroup(page, '小张')
    const updating = card('乙组 · 小张')
    assert.equal(await updating.count(), 1)
    await updating.getByText('已确认', { exact: true }).waitFor()
    await updating.getByText('有更新', { exact: true }).waitFor()
    assert.equal(await updating.getByRole('checkbox').count(), 0)
    await page.getByText('待确认 1 组', { exact: true }).waitFor()
    if (value === '蓝色外套') {
      await updating.getByText('参考图已变化').waitFor()
      const search = page.getByRole('textbox', { name: '搜索对象' })
      await search.fill('小张')
      await page.getByText('待确认 0/1 组', { exact: true }).waitFor()
      const next = button('下一组')
      assert.ok(await next.isDisabled())
      await button('核对更新').click()
      await detail.getByRole('heading', { name: /乙组/ }).waitFor()
      const viewport = page.viewportSize()
      const header = detail.getByRole('toolbar')
      const reference = detail.getByRole('region', { name: '项目参考', exact: true })
      const original = detail.getByRole('region', { name: '本场原文' })
      for (const [width, height] of [[683, 384], [1024, 440], [375, 768]]) {
        await page.setViewportSize({ width, height })
        await reference.getByText('参考图已变化').waitFor({ timeout: 3000 })
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.ok((await header.boundingBox()).height <= (height <= 440 ? 44 : 56))
        if (width === 375) {
          assert.ok((await name.boundingBox()).y < (await description.boundingBox()).y)
          assert.ok((await description.boundingBox()).y < (await reference.boundingBox()).y)
          assert.ok((await reference.boundingBox()).y < (await original.boundingBox()).y)
        }
        await button('定位依据').click({ timeout: 3000 })
        const title = await header.boundingBox()
        const text = await original.boundingBox()
        assert.ok(title.y >= 0 && title.y + title.height <= text.y && text.y < height, JSON.stringify({width, height, title, text}))
        assert.ok(await detail.evaluate(el => el.scrollWidth <= el.clientWidth))
      }
      await page.setViewportSize(viewport)
      await selectObjectGroup(page, '小张')
      await updating.waitFor()
      assert.equal(await detail.count(), 0)
      assert.ok(await next.isDisabled())
      assert.equal(await page.getByRole('button', { name: '确认为同一对象' }).count(), 0)
      await search.fill('')
      await send(image, { file_id: 'object-browser-image' }, 'PATCH')
    }
    assert.deepEqual((await read()).contexts.b.objects, changed.contexts.b.objects)
    await button('核对更新').click({ timeout: 4000 })
    await page.getByRole('navigation', { name: '对象分组' }).waitFor()
    await page.getByText('当前描述 · 暗红外套', { exact: true }).waitFor()
    assert.equal(await detail.getByRole('textbox', { name: '形象描述' }).inputValue(), '')
    assert.equal(await detail.getByRole('combobox', { name: /的故事身份$/ }).count(), 0)
    await detail.getByRole('heading').getByRole('button', { name: '小张', exact: true }).click()
    await page.waitForFunction(id => document.activeElement.id === 'cross-object-' + id, original.id)
    if (value === '青色外套') return button('核对更新').click()
    await button('返回').click()
    await open('小张 · 待确认')
    assert.equal(await name.inputValue(), '小张替身')
    assert.equal(await description.inputValue(), '暗红外套')
    await detail.getByText('当前描述 · 暗红外套').waitFor()
    await detail.getByText('新描述 · ' + value).waitFor()
  }
  await update('青色外套')
  const keep = page.getByRole('radio', { name: '保留当前描述' })
  const useNew = page.getByRole('radio', { name: '使用新描述' })
  const custom = page.getByRole('radio', { name: '自定义描述' })
  assert.equal(await keep.count(), 1)
  assert.ok(!await keep.isChecked())
  const keepName = page.getByRole('radio', { name: '保留当前名称' })
  assert.ok(!await keepName.isChecked())
  assert.equal(await name.inputValue(), '小张替身')
  await keepName.check()
  assert.ok(await button('保存修改').isDisabled())
  const originalDraft = await read()
  await useNew.check()
  assert.equal(await description.inputValue(), '青色外套')
  await keep.check()
  assert.equal(await description.inputValue(), '暗红外套')
  assert.equal((await read()).revision, originalDraft.revision)
  const saveOnly = async () => {
    await button('保存修改').click()
  }
  await saveOnly()
  await keep.waitFor({ state: 'hidden' })
  assert.ok(await button('下一组').isEnabled())
  assert.equal(await name.inputValue(), '小张替身')
  await button('返回').click()
  await page.getByRole('tab', { name: '待确认 1' }).waitFor()
  assert.deepEqual((await read()).contexts.b.objects, changed.contexts.b.objects)
  await update('蓝色外套')
  await keepName.check()
  await useNew.check()
  assert.equal(await description.inputValue(), '蓝色外套')
  await custom.check()
  await description.fill('深蓝色外套')
  await keep.check()
  await custom.check()
  assert.equal(await description.inputValue(), '深蓝色外套')
  assert.deepEqual((await read()).contexts.b.objects, changed.contexts.b.objects)
  await page.route('**/cross-scene-objects?*', route => route.abort(), { times: 1 })
  await button('确认更新').click()
  await detail.getByRole('alert').filter({ hasText: /网络|失败|连接|Failed to fetch/ }).first().waitFor()
  assert.equal(await description.inputValue(), '深蓝色外套')
  await button('返回对象列表').click()
  await button('放弃修改').click()
  await detail.waitFor({ state: 'hidden' })
  assert.deepEqual((await read()).contexts.b.objects, changed.contexts.b.objects)
  await page.reload()
  await page.getByRole('tab', { name: '待确认 1 · 有更新 1' }).click()
  await button('全场对象管理').click()
  if (!await detail.getByText('新描述 · 蓝色外套').isVisible()) await button('核对更新').click()
  assert.equal(await description.inputValue(), '暗红外套')
  assert.ok(!await custom.isChecked())
  await detail.getByText('新描述 · 蓝色外套').waitFor({ timeout: 2500 })
  await useNew.check()
  assert.equal(await description.inputValue(), '蓝色外套')
  await custom.check()
  await description.fill('深蓝色外套')
  await keepName.check()
  await button('返回').click()
  await button('放弃修改').click()
  assert.deepEqual((await read()).contexts.b.objects, changed.contexts.b.objects)
  await button('全场对象管理').click()
  await detail.getByText('新描述 · 蓝色外套').waitFor()
  await keepName.check()
  await custom.check()
  await description.fill('深蓝色外套')
  await saveOnly()
  await custom.waitFor({ state: 'hidden' })
  await button('返回').click()
  await page.getByRole('tab', { name: '待确认 1' }).waitFor()
  const after = await read()
  assert.deepEqual(after.contexts.b.objects, [{ ...changed.contexts.b.objects[0], description: '深蓝色外套' }])
  assert.deepEqual(after.contexts.a, initial.contexts.a)
  assert.deepEqual((await send(cross)).items.filter(row => !row.adopted).map(row => row.candidate.name), ['老李'])
  assert.deepEqual(await resource(), originalResource)
  await send(control, { pause_worker: true })
  await button('生成分镜（3 场）').click()
  const until = async (get, ready) => {
    for (let i = 0; i < 120; i++) {
      const data = await get()
      if (ready(data)) return data
      await delay(150)
    }
    console.error(await get())
    assert.fail('等待分镜任务超时')
  }
  const queued = await until(read, state => state.runs.length === 2)
  assert.deepEqual(queued.waiting_scene_ids, ['c'])
  const edit = (state, object_description) => send(path + '/context' + query, {
    revision: state.revision, expected_impact: state.object_impact, scene_id: 'b', scope: 'object', object_id: original.id, object_action: 'refresh',
    object_description, choices: { [original.id]: original.asset_id }, expected_images: { [original.id]: original.image_file_id },
  }, 'PUT')
  const unchanged = await edit(queued, '深蓝色外套')
  assert.deepEqual(unchanged.runs, queued.runs)
  assert.deepEqual(unchanged.waiting_scene_ids, ['c'])
  const revised = await edit(unchanged, '白色风衣')
  assert.deepEqual(revised.runs, [queued.runs[0]])
  assert.deepEqual(revised.waiting_scene_ids, [])
  await send(control, { pause_worker: false })
  const designs = async () => (await (await page.request.get(control)).json()).group_designs || []
  const received = await until(designs, inputs => inputs.length >= 2)
  const input = received.find(item => item.script_text === '乙组。小张。老李。')
  assert.deepEqual(input.objects, [{ id: original.id, name: '小张替身', kind: 'character', excerpt: '小张。',
    story_id: original.story_id || original.id, description: '深蓝色外套',
    appearance_id: 'default', appearance_name: '', appearance_description: '' }])
  assert.deepEqual(input.shooting_notes.map(item => item.text).sort(), ['全程低机位', '替身必须出镜'])
  assert.deepEqual(input.prepared_reference_ids, [original.id])
  assert.ok(input.video_timing)
  const historical = await until(read, state => state.comparison_shots.b && state.runs[0]?.review_status === 'passed')
  assert.deepEqual(historical.runs.map(run => run.task_id), [queued.runs[0].task_id])
  await send(path + '/generate' + query, { revision: historical.revision })
  const complete = await until(read, state => state.runs.length === 3 && state.runs.every(run => run.review_status === 'passed'))
  assert.deepEqual((await designs()).filter(item => item.script_text === input.script_text)
    .map(item => item.objects[0].description), ['深蓝色外套', '白色风衣'])
  const final = await edit(complete, '绿色披肩')
  assert.deepEqual(final.runs.map(run => run.task_id), [queued.runs[0].task_id])
  assert.deepEqual(final.comparison_shots, { b: ['乙组。小张。老李。'], c: ['阿青离场。'] })
  // 两场分别保留与接受，前场只有描述变化，原有成果必须继续有效。
  await send(control, { group_members: ['小张'], group_description: '新雨衣' })
  await extract(['a', 'b'])
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=costume&draft=' + id + '&step=configure')
  await button('全场对象管理').click()
  await button('收起成员').or(button('展开成员')).waitFor()
  if (await button('展开成员').isVisible()) await button('展开成员').click()
  await button('定位甲组 · 小张').click()
  assert.equal(await keepName.count(), 0)
  await keep.check()
  await button('定位乙组 · 小张').click()
  await keepName.check()
  await useNew.check()
  assert.equal(await description.inputValue(), '新雨衣')
  await button('定位甲组 · 小张').click()
  assert.ok(await keep.isChecked())
  await button('保存修改').click()
  await keep.waitFor({ state: 'hidden', timeout: 4000 })
  const verified = await read()
  assert.deepEqual(verified.contexts.a.objects, final.contexts.a.objects)
  assert.equal(verified.contexts.b.objects[0].description, '新雨衣')
  assert.deepEqual(verified.runs.map(run => run.task_id), [queued.runs[0].task_id])
  await send(control, { group_members: ['小张', '老李'], group_description: '更新候选' })
  await extract(['b'])
  await page.reload()
  await button('定位乙组 · 小张').click()
  const removeUpdate = async () => {
    const entry = page.getByRole('article', { name: '乙组 · 小张' }).getByText('小张', { exact: true })
    await entry.or(button('乙组 · 小张的更多操作')).waitFor()
    if (await entry.isVisible()) await entry.click()
    await button('乙组 · 小张的更多操作').click({ timeout: 3500 })
    await page.getByRole('menuitem', { name: '移除对象' }).click()
    await page.getByText('本次更新将一并移除，保留其他候选和项目资源。').waitFor()
  }
  await removeUpdate()
  await page.getByRole('button', { name: /^取 *消$/ }).click()
  assert.deepEqual((await read()).contexts.b.objects, verified.contexts.b.objects)
  await removeUpdate()
  const beforeRemoval = await read()
  await page.route('**/context?*', async route => {
    const result = await route.fetch()
    assert.ok(result.ok())
    await route.abort()
  }, { times: 1 })
  await button('确认移除').click()
  await button('已确认 1/2').waitFor()
  await page.reload()
  await button('已确认 1/2').waitFor()
  const removed = await read()
  assert.equal(removed.revision, beforeRemoval.revision + 1)
  assert.deepEqual(removed.contexts.b.objects, [])
  assert.equal(removed.contexts.b.skipped_objects, false)
  assert.deepEqual((await send(cross)).items.map(item => item.candidate.name), ['小张', '老李'])
  assert.deepEqual(await resource(), originalResource)
  // 先调整归属及参考，再核对更新。选择范围仍只有未采用的老李。
  await send(control, { group_members: ['小张'], group_description: '新披肩' })
  await extract(['a'])
  await page.reload()
  await selectObjectGroup(page, '小张')
  await keep.waitFor()
  const target = (await send(cross)).items.find(row => row.scene_id === 'b')
  await button('移动到分组').and(page.locator('[aria-description="甲组 · 小张"]')).click({ timeout: 3000 })
  await page.getByRole('region', { name: '移动「小张」到分组' }).getByRole('button', { name: /老李/ }).click()
  await chooseMemberReference(page, '甲组 · 小张', '换装参考')
  assert.equal(await keep.isChecked(), false)
  await saveOnly()
  await button('确认改稿').click()
  await button('已确认 1/2').waitFor()
  await page.reload()
  const moved = await read()
  assert.equal(moved.contexts.a.objects[0].story_id, target.candidate.id)
  assert.equal(moved.contexts.a.objects[0].asset_id, 'costume-character')
  assert.equal(moved.contexts.a.objects[0].description, '甲组服装')
  assert.equal(moved.object_review_states.a, 'pending')
  await detail.getByText('新描述 · 新披肩').waitFor()
  await useNew.check()
  await saveOnly()
  await useNew.waitFor({ state: 'hidden' })
  const updated = await read()
  assert.deepEqual(updated.contexts.a.objects[0], { ...moved.contexts.a.objects[0], description: '新披肩' })
  assert.equal(updated.object_review_states.a, 'reviewed')
  console.log('Scene object description passed')
} catch (error) {
  console.error(error, await page.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
