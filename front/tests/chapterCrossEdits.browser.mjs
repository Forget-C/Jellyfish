import { chooseMemberReference } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-cross-edits-', port: 4986, apiPort: 8986, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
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
  const scenes = Array.from('abcdef', (id, i) => ({ id, title: id + '组', span: { start: i * 18, end: i * 18 + 18 } }))
  const text = scenes.map(scene => '甲组。小张。林渡。工程师。老李。' + scene.id + '。').join('')
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes }, 'PUT')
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
  await send(control, { group_members: ['小张', '林渡', '工程师'] })
  await extract(scenes.map(scene => scene.id))
  const before = await send(cross)
  const changes = {}
  for (const row of before.items) {
    const story = before.items.find(item => item.candidate.name === row.candidate.name)
    const change = changes[row.scene_id] ??= { task_id: row.task_id, items: {} }
    change.items[row.candidate.id] = { story_id: story.candidate.id }
    if (row.candidate.name === '小张' && ['b', 'c'].includes(row.scene_id))
      change.items[row.candidate.id].name = '雨夜' + row.scene_id
    if (row.scene_id === 'a' && row.candidate.name === '小张') Object.assign(change.items[row.candidate.id], {
      reference_changed: true, asset_id: 'object-browser-character', image_file_id: 'object-browser-image',
    })
  }
  await send(path + '/candidate-edits' + query, { revision: before.revision, changes }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  const check = name => page.getByRole('checkbox', { name, exact: true })
  await page.goto(origin + '/projects/' + project + '?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await page.getByRole('navigation', { name: '场次范围' }).getByRole('checkbox', { name: '全选' }).click()
  await button('已选 0/6').waitFor()
  await button('全场对象管理').click()
  const search = page.getByRole('textbox', { name: '搜索对象' })
  const nav = page.getByRole('navigation', { name: '对象分组' })
  const group = nav.locator('.storyboard-object-group').filter({ hasText: '小张' }).first()
  const current = () => nav.locator('[aria-current=true] strong').innerText()
  const progress = button('已确认 0/18')
  await progress.waitFor()
  await search.fill('雨夜')
  await group.getByRole('button', { name: '展开成员' }).click()
  const active = await current()
  const start = async () => {
    await progress.focus()
    await button('批量确认（18）').click()
  }
  const submit = n => button('确认（' + n + '）')
  const cards = page.getByRole('region', { name: '场次成员' })
  const card = cards.getByRole('article', { name: 'a组 · 小张' })
  const member = button('定位a组 · 小张')
  const boxes = () => Promise.all([group.locator('[aria-current] strong'), member.locator('strong'), card,
    card.getByRole('img', { name: '已有角色' }), card.locator('strong'), card.getByRole('heading')].map(locator => locator.boundingBox()))
  const initial = await boxes()
  assert.ok(initial.every(Boolean))
  const original = await read()
  await start()
  const all = check('全选匹配项')
  await all.waitFor({ timeout: 3500 })
  await submit(2).waitFor()
  assert.deepEqual(await boxes(), initial)
  assert.ok(await all.isChecked())
  const parent = group.getByRole('checkbox', { name: '全选本组' })
  assert.ok(await parent.evaluate(input => input.indeterminate))
  assert.match(await parent.getAttribute('aria-description'), /筛选外 4 个/)
  await parent.check()
  await submit(6).waitFor()
  await all.uncheck()
  await submit(4).waitFor()
  await button('筛选外 4').click()
  await button('返回全部对象').click()
  assert.equal(await search.inputValue(), '雨夜')
  const child = group.getByRole('checkbox', { name: '勾选a组 · 小张' })
  await child.uncheck()
  const cardCheck = card.getByRole('checkbox')
  assert.ok(!await cardCheck.isChecked())
  await cardCheck.check()
  assert.ok(await child.isChecked())
  await member.click()
  const detail = page.getByRole('region', { name: '对象详情' })
  const chosen = detail.getByRole('checkbox', { name: '选择a组 · 小张' })
  await chosen.uncheck()
  assert.ok(!await child.isChecked())
  assert.ok(await detail.getByLabel('本场名称').isDisabled())
  assert.equal(await button('分组操作').count(), 0)
  await search.fill('林渡')
  const nextGroup = nav.locator('[aria-current]').filter({ hasText: '林渡' })
  await nextGroup.click()
  await all.check()
  await submit(9).waitFor()
  await button('取消').click()
  await page.mouse.move(0, 0)
  await progress.waitFor()
  assert.equal(await search.inputValue(), '雨夜')
  assert.equal(await current(), active)
  assert.deepEqual(await boxes(), initial)
  assert.equal(await page.getByRole('checkbox').count(), 0)
  assert.equal((await read()).revision, original.revision)
  await page.setViewportSize({ width: 1280, height: 490 })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const panel = page.locator('.storyboard-cross-scene')
  const scroll = locator => locator.evaluate(node => (node.scrollTop = 40, node.scrollTop))
  const tops = () => Promise.all([nav, panel].map(locator => locator.evaluate(node => node.scrollTop)))
  const scrolled = await Promise.all([nav, panel].map(scroll))
  assert.ok(scrolled.every(value => value > 0))
  await start()
  assert.deepEqual(await tops(), scrolled)
  await button('取消').click()
  await page.mouse.move(0, 0)
  await progress.waitFor()
  assert.deepEqual(await tops(), scrolled)
  await page.setViewportSize({ width: 1280, height: 720 })
  await start()
  await all.uncheck()
  assert.ok(await submit(0).isDisabled())
  await parent.check()
  await page.context().setOffline(true)
  try {
    const failure = page.waitForEvent('requestfailed', req => req.url().includes('cross-scene-objects'))
    await submit(6).click()
    await failure
    await page.getByRole('button', { name: /刷\s*新/ }).waitFor({ timeout: 5000 })
  } finally { await page.context().setOffline(false) }
  assert.ok(await parent.isChecked())
  await submit(6).click()
  await page.mouse.move(0, 0)
  await button('已确认 6/18').waitFor()
  assert.equal(await page.getByRole('checkbox').count(), 0)
  assert.equal(await search.inputValue(), '雨夜')
  const result = await read()
  assert.deepEqual(result.scenes, original.scenes)
  assert.equal(result.revision, original.revision + 1)
  for (const scene of scenes) assert.equal(result.contexts[scene.id].objects.length, 1)
  assert.equal(result.contexts.a.objects[0].image_file_id, 'object-browser-image')
  await page.reload()
  await button('已确认 6/18').waitFor()
  assert.equal(await page.getByRole('checkbox').count(), 0)
  // 修改正式参考不应隐式确认候选，勾选期间不允许修改参考和分组。
  const formal = page.waitForResponse(response => response.url().includes('/cross-scene-objects?') &&
    response.request().method() === 'POST')
  await chooseMemberReference(page, 'a组 · 小张', '换装参考')
  assert.ok((await formal).ok())
  const changed = await read()
  assert.equal(changed.contexts.a.objects[0].asset_id, 'costume-character')
  assert.deepEqual(changed.candidate_edits, result.candidate_edits)
  await search.fill('林渡')
  await nav.locator('[aria-current]').filter({ hasText: '林渡' }).click()
  const staged = page.waitForResponse(response => response.url().includes('/candidate-edits?'))
  await chooseMemberReference(page, 'a组 · 林渡', '已有角色')
  assert.ok((await staged).ok())
  const candidate = await read()
  assert.deepEqual(candidate.contexts, changed.contexts)
  const resume = async () => {
    await button('已确认 6/18').focus()
    await button('批量确认（12）').click()
    await submit(6).waitFor()
  }
  await resume()
  assert.equal(await button('批量配置参考').count(), 0)
  assert.equal(await button('移动到分组').count(), 0)
  await all.uncheck()
  const other = await device()
  await other.goto(page.url())
  await other.getByRole('button', { name: '接管编辑', exact: true }).click()
  await button('接管编辑').waitFor()
  await submit(0).waitFor({ state: 'hidden' })
  assert.equal(await nav.getByRole('checkbox').count(), 0)
  assert.equal((await read()).revision, candidate.revision)
  await button('接管编辑').click()
  await other.getByRole('button', { name: '接管编辑', exact: true }).waitFor()
  await other.close()
  await resume()
  // 提交后回执丢失，重试仍应只生效一次。
  const attempts = []
  await page.route('**/cross-scene-objects?*', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length > 1) return route.continue()
    const committed = await route.fetch()
    assert.ok(committed.ok())
    await route.abort()
  })
  await submit(6).click()
  await page.mouse.move(0, 0)
  await button('已确认 12/18').waitFor({ timeout: 7000 })
  assert.ok(attempts.length === 1 || attempts.length === 2)
  if (attempts.length === 2) assert.deepEqual(attempts[0], attempts[1])
  const both = await read()
  assert.equal(both.revision, candidate.revision + 1)
  assert.equal(both.contexts.a.objects.find(row => row.name === '林渡').asset_id, 'object-browser-character')
  assert.equal(both.contexts.a.objects.find(row => row.name === '小张').asset_id, 'costume-character')
  await send(control, { pause_worker: true })
  // 重提一场，另外五场的确认范围不得被迟到的新结果扩大。
  await send(path + '/objects' + query + '&scene_id=f&request_id=' + crypto.randomUUID()
    + '&discard_candidate_revision=' + both.revision, {})
  await page.reload()
  await search.fill('工程师')
  await button('已确认 12/18').focus()
  await button('批量确认（5）').click()
  await submit(5).waitFor()
  await send(control, { pause_worker: false })
  const notice = button('已核对范围')
  await notice.waitFor({ timeout: 6500 })
  assert.ok(await submit(5).isDisabled())
  await notice.click()
  assert.ok(await submit(5).isEnabled())
  const newBatch = (await send(cross)).items.find(row => row.scene_id === 'f' && row.candidate.name === '工程师')
  assert.notEqual(newBatch.task_id, both.object_task_ids.f)
  const pending = (await send(cross)).items.find(row => row.scene_id === 'e' && row.candidate.name === '工程师')
  const latest = await read()
  await send(path + '/context' + query, { revision: latest.revision, scope: 'object', object_action: 'discard',
    scene_id: 'e', object_id: pending.candidate.id, object_task: pending.task_id, choices: { [pending.candidate.id]: null } }, 'PUT')
  await submit(5).click()
  await notice.waitFor({ timeout: 6500 })
  assert.ok(await submit(4).isDisabled())
  await notice.click()
  await submit(4).click()
  await page.mouse.move(0, 0)
  await button('已确认 16/17').waitFor({ timeout: 6500 })
  const remaining = (await send(cross)).items.filter(row => !row.adopted)
  assert.deepEqual(remaining.map(row => row.candidate.id), [newBatch.candidate.id])
} finally { await cleanup() }
