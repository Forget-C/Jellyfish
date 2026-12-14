import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-pending-groups-', port: 4953, apiPort: 8953, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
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
  await send(control, { group_members: ['小张'] })
  await extract(scenes.map(scene => scene.id))
  const before = await send(cross)
  await send(path + '/candidate-edits' + query, { revision: before.revision,
    changes: Object.fromEntries(before.items.slice(0, 2).map(row => [row.scene_id, {
      task_id: row.task_id, items: { [row.candidate.id]: { selected: false } },
    }])) }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=costume&draft=' + id + '&step=configure')
  await button('全场对象管理').click()
  const checks = page.getByRole('checkbox', { name: /^比对/ })
  const all = page.getByRole('checkbox', { name: '全选本组', exact: true })
  await checks.first().uncheck()
  assert.equal(await all.count(), 0)
  const quick = button('确认分组')
  assert.equal(await quick.count(), 0)
  await button('去核对').press('Enter', { timeout: 3000 })
  assert.ok(!await checks.first().isChecked())
  const children = page.getByRole('button', { name: /^定位[a-f]组 · 小张/ })
  assert.equal(await children.count(), 6)
  for (let i = 0; i < 6; i++) assert.equal(await children.nth(i).locator('small').innerText(), '第 ' + (i + 1) + ' 场 · 待采用')
  await checks.first().check()
  await quick.focus({ timeout: 3000 })
  await page.getByText('确认本组 6 个对象属于同一人物，符合条件的对象将预选，正式采用后生效。').waitFor()
  await quick.press('Enter')
  await page.getByText('✓ 已确认', { exact: true }).waitFor({ timeout: 4000 })
  await button('确认采用（4）').waitFor()
  await page.getByText('✓ 已确认', { exact: true }).waitFor({ state: 'hidden', timeout: 3000 })
  const review = await send(cross)
  assert.ok(review.items.every(row => !row.adopted && row.story_id === before.items[0].candidate.id))
  assert.deepEqual(review.items.filter(row => row.selected === false).map(row => row.scene_id), ['a', 'b'])
  await all.waitFor({ timeout: 2500 })
  assert.ok(await all.evaluate(node => node.indeterminate))
  await all.click()
  await button('确认采用（6）').waitFor()
  assert.ok(await all.isChecked())
  const cleared = page.waitForResponse(response => response.url().includes('/candidate-edits') && response.ok())
  await all.uncheck()
  await cleared
  assert.ok(!await all.evaluate(node => node.indeterminate))
  await button('返回').click()
  await button('全场对象管理').click()
  await all.waitFor()
  assert.ok(!await all.isChecked())
  const unselected = await send(cross)
  assert.ok(unselected.items.every(row => !row.selected && !row.adopted))
  assert.equal(unselected.revision, review.revision)
  await button('返回').click()
  await send(cross, { revision: review.revision, decisions: Object.fromEntries(review.items.map(row => [row.candidate.id,
    { task_id: row.task_id, story_id: review.items[0].candidate.id, ...(['a', 'b'].includes(row.scene_id) && { asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }) }])) })
  // a、b 共用的参考已变化，b 还有文字更新，三项问题涉及两名成员。
  await send(control, { group_description: '蓝色外套' })
  await extract(['b'])
  const images = studio + '/entities/character/object-browser-character/images'
  const image = images + '/' + (await send(images)).items[0].id
  await send(image, { file_id: 'costume-image' }, 'PATCH')
  await page.reload()
  await button('全场对象管理').click()
  await page.getByText('已采用 6 · 未采用 0', { exact: true }).waitFor()
  await page.getByText('待核对 1 组', { exact: true }).waitFor({ timeout: 4000 })
  const choose = async (label, option) => {
    await page.getByLabel(label, { exact: true }).click()
    await page.getByText(option, { exact: true }).last().click()
  }
  const search = page.getByRole('textbox', { name: '搜索对象' })
  await search.fill('小张')
  await choose('全部类型', '人物')
  await choose('所属场次', 'c组')
  await choose('处理状态', '待核对')
  await page.getByText('待核对 0/1 组').waitFor({ timeout: 3500 })
  const next = button('下一组')
  await next.waitFor({ timeout: 2500 })
  assert.ok(await next.isDisabled())
  const nav = page.getByRole('navigation', { name: '对象分组' })
  assert.equal(await nav.locator('button[aria-current]').count(), 0)
  await choose('所属场次', 'a组')
  await page.getByText('待核对 1/1 组').waitFor({ timeout: 3500 })
  assert.equal(await page.getByRole('article').count(), 6)
  await button('重置筛选').click()
  await page.getByText('待核对 1 组').waitFor()
  const count = n => page.getByText(n + ' 个对象待核对', { exact: true }).waitFor({ timeout: 3500 })
  await count(2)
  if (await nav.getByRole('button', { name: '展开成员' }).count()) await button('展开成员').click()
  const secondMember = children.nth(1)
  await secondMember.focus()
  const fullStatus = page.getByRole('tooltip').filter({ hasText: '参考失效' })
  await fullStatus.getByText(/有更新.*已采用/).waitFor({ timeout: 3500 })
  const label = secondMember.locator('small')
  assert.equal(await label.innerText(), '第 2 场 · 参考失效')
  const position = await secondMember.boundingBox()
  await button('核对更新').click()
  await page.getByRole('radio', { name: '使用新描述' }).check()
  await page.getByRole('region', { name: '对象详情' }).getByRole('heading').getByRole('button', { name: '小张', exact: true }).click()
  await count(2)
  assert.match(await label.innerText(), /第 2 场 · 参考失效.*●/)
  assert.deepEqual(await secondMember.boundingBox(), position)
  await secondMember.focus()
  await fullStatus.waitFor()
  assert.doesNotMatch(await fullStatus.innerText(), /有更新/)
  await button('返回').click()
  await button('放弃修改').click()
  await send(image, { file_id: 'object-browser-image' }, 'PATCH')
  await button('全场对象管理').click()
  await count(1)
  await button('核对更新').click()
  await page.getByRole('radio', { name: '使用新描述' }).check()
  await page.getByRole('region', { name: '对象详情' }).getByRole('heading').getByRole('button', { name: '小张', exact: true }).click()
  await page.getByText('待核对 0 组', { exact: true }).waitFor()
  await button('返回').click()
  await button('放弃修改').click()
  await button('全场对象管理').click()
  await count(1)
  await button('返回').click()
  await send(control, { group_members: ['林渡', '工程师', '老李'] })
  await extract(['a', 'b', 'c'])
  await page.reload()
  await button('全场对象管理').click()
  const group = name => nav.locator('.storyboard-object-group').filter({ hasText: name })
  const action = (name, label = '确认分组') => group(name).getByRole('button', { name: label, exact: true })
  await action('林渡', '展开成员').click()
  await button('定位c组 · 林渡').click()
  const heading = page.getByRole('heading', { name: /林渡.*第 3 场/ })
  await heading.waitFor()
  await page.context().setOffline(true)
  await action('老李').click()
  const retry = action('老李', '重试确认')
  await retry.waitFor({ timeout: 3500 })
  await page.context().setOffline(false)
  // 清单打开后，其他操作将第三场的工程师单独分组。旧范围必须整组拒绝。
  const previous = await send(cross)
  const engineer = previous.items.find(row => row.scene_id === 'c' && row.candidate.name === '工程师')
  await send(path + '/candidate-edits' + query, { revision: previous.revision, changes: {
    c: { task_id: engineer.task_id, items: { [engineer.candidate.id]: { story_id: engineer.candidate.id } } },
  } }, 'PUT')
  await action('工程师').press('Enter')
  await action('工程师', '重试确认').focus({ timeout: 3500 })
  await page.getByRole('tooltip').filter({ hasText: '范围已变化' }).waitFor()
  const refreshed = await send(cross)
  assert.equal(refreshed.items.filter(row => row.candidate.name === '工程师' && row.story_id).length, 1)
  await action('工程师', '重试确认').focus()
  await page.getByText(/确认本组 2 个对象属于同一人物/).waitFor()
  await action('工程师', '重试确认').press('Enter')
  await action('林渡').press('Enter')
  await button('确认采用（6）').waitFor()
  await heading.waitFor()
  await action('工程师', '展开成员').waitFor()
  await action('林渡', '收起成员').waitFor()
  await retry.click()
  await button('确认采用（9）').waitFor()
  await heading.waitFor()
  assert.equal((await send(cross)).items.filter(item => !item.story_id).length, 0)
  const second = crypto.randomUUID()
  const names = Array.from({ length: 10 }, (_, i) => (i < 3 ? '林' : '杨') + i)
  const part = '甲组。' + names.join('。') + '。'
  await send(studio + '/chapters', { id: 'review', project_id: project, title: '复核', index: 1, raw_text: part.repeat(2) })
  const another = studio + '/chapters/review/storyboard-drafts/' + second
  const initial = await send(another + query, { revision: 0, stage: 'configure',
    scenes: scenes.slice(0, 2).map((scene, i) => ({ ...scene, span: { start: part.length * i, end: part.length * (i + 1) } })),
    source_version: createHash('sha256').update(part.repeat(2)).digest('hex') }, 'PUT')
  await send(control, { group_members: names })
  await send(another + '/object-batch' + query, { revision: initial.revision, request_id: crypto.randomUUID(),
    targets: { a: null, b: null } })
  for (let i = 0; i < 80 && (await send(another + '/cross-scene-objects' + query)).items.length !== 20; i++) await delay(150)
  await page.evaluate(({ project, second }) => {
    localStorage.setItem('storyboard-cross:' + JSON.stringify([project, 'review', second]), JSON.stringify({
      pendingOnly: true, search: '林', scene: 'a', status: '已采用', kind: 'character', expanded: ['name:character:林0'],
    }))
  }, { project, second: initial.id })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=review&draft=' + second + '&step=configure')
  await button('全场对象管理').click()
  await page.getByText('待核对 3/10 组').waitFor({ timeout: 4000 })
  assert.equal(await search.inputValue(), '林')
  assert.equal(await nav.locator('button[aria-current]').count(), 3)
  assert.equal(await nav.getByRole('button', { name: /^定位/ }).count(), 2)
  await page.getByText('已采用 0 · 未采用 20').waitFor()
  for (const name of ['林1', '林2', '林0']) {
    await next.click()
    assert.match(await nav.locator('button[aria-current=true]').innerText(), new RegExp(name))
    assert.equal(await search.inputValue(), '林')
    assert.equal(await page.getByRole('article').count(), 2)
  }
  assert.equal(await nav.getByRole('button', { name: '收起成员' }).count(), 3)
  await action('林0').click()
  await page.getByText('待核对 2/9 组').waitFor({ timeout: 3500 })
  assert.match(await nav.locator('button[aria-current=true]').innerText(), /林0/)
  const currentName = () => nav.locator('button[aria-current=true] strong').allInnerTexts()
  await button('筛选外 2').click()
  await button('返回全部对象').click()
  assert.deepEqual(await currentName(), ['林0'])
  await next.click()
  assert.match(await nav.locator('button[aria-current=true]').innerText(), /林1/)
  assert.equal(await nav.locator('button[aria-current]').count(), 2)
  await button('重置筛选').click()
  await page.getByText('待核对 9 组').waitFor()
  await group('林0').locator('button[aria-current]').click()
  await choose('处理状态', '待核对')
  assert.deepEqual(await currentName(), ['林1'])
  // 真实服务器完成确认后丢失响应。客户端应重读已生效决定，不能重复提交。
  const anotherReview = () => send(another + '/cross-scene-objects' + query)
  const prior = await anotherReview()
  await page.route('**/candidate-edits?*', async route => {
    const response = await route.fetch()
    assert.ok(response.ok())
    await route.abort()
  }, { times: 1 })
  await action('林1').click()
  await page.getByText('待核对 8/8 组').waitFor({ timeout: 3500 })
  assert.deepEqual(await currentName(), ['林1'])
  await button('重置筛选').click()
  const recovered = await anotherReview()
  assert.equal(recovered.revision, prior.revision + 1)
  assert.ok(recovered.items.every(item => !item.adopted))
  await action('林1', '林1 · 分组操作').click()
  await page.getByRole('menuitem', { name: '修改故事身份名称' }).click()
  await page.getByLabel('故事身份名称', { exact: true }).fill('未提交的称呼')
  const other = await device({ hasTouch: true })
  await other.goto(page.url())
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  assert.equal(await nav.getByRole('button', { name: '确认分组', exact: true }).count(), 0)
  await action('林2', '去核对').press('Enter')
  assert.match(await nav.locator('[aria-current=true]').innerText(), /林2/)
  assert.equal(await nav.getByRole('button', { name: '移动到分组' }).count(), 0)
  assert.equal(await page.getByRole('checkbox', { disabled: false }).count(), 0)
  await other.getByText('待核对 8 组').waitFor()
  const touchConfirm = other.locator('.storyboard-object-group').filter({ hasText: '林2' }).getByRole('button', { name: '确认分组' })
  await touchConfirm.getByText('全组 2 个 · 仅预选').waitFor()
  await touchConfirm.tap({ trial: true })
  const target = await touchConfirm.boundingBox()
  assert.ok(target.width >= 36 && target.height >= 36)
  await touchConfirm.tap()
  await other.getByText('待核对 7 组').waitFor()
  await button('核对未保存输入').click()
  await page.getByText(/未提交的称呼/).last().waitFor()
  assert.equal((await anotherReview()).revision, prior.revision + 2)
  const third = crypto.randomUUID()
  const shared = studio + '/chapters/review/storyboard-drafts/' + third
  const initialized = await send(shared + query, { revision: 0, stage: 'configure',
    scenes: [{ id: 'a', title: '共图', span: { start: 0, end: part.length } }],
    source_version: createHash('sha256').update(part.repeat(2)).digest('hex') }, 'PUT')
  await send(control, { group_members: names.slice(0, 2).map(name => ({
    name, kind: 'character', excerpt: name + '。', asset_id: 'object-browser-character',
  })) })
  await send(shared + '/object-batch' + query, { revision: initialized.revision, request_id: crypto.randomUUID(),
    targets: { a: null } })
  const sharedReview = () => send(shared + '/cross-scene-objects' + query)
  for (let i = 0; i < 80 && (await sharedReview()).items.length !== 2; i++) await delay(150)
  const snapshot = await sharedReview()
  assert.deepEqual(snapshot.items.map(row => row.reason_code), ['shared_image', 'shared_image'])
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=review&draft=' + third + '&step=configure')
  await button('全场对象管理').click()
  for (const name of ['林1', '林0']) {
    await action(name, '去核对').click()
    await page.getByRole('region', { name: '对象详情' }).getByRole('heading', { name: new RegExp(name) }).waitFor()
    await button('分组操作').click()
    await page.getByRole('menuitem', { name: '作为独立对象' }).waitFor()
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(await sharedReview(), snapshot)
  await page.mouse.move(0, 0)
  await group('林1').locator('button[aria-current]').focus()
  await page.getByRole('tooltip').filter({ hasText: '林1' }).first().waitFor({ timeout: 2500 })
  console.log(output)
} finally {
  await cleanup()
}
