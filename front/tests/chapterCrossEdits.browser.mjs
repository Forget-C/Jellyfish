import { chooseMemberReference, selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-cross-edits-', port: 4986, apiPort: 8986, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/group/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const url = origin + '/projects/' + project + '?tab=chapters&canvases=group&draft=' + id + '&step=configure'
  const send = async (url, method = 'GET', data) => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const first = '🌧小张。'
  const text = first + '甲组。小张。老李。阿霞。'
  await send(studio + '/chapters', 'POST', { id: 'group', project_id: project, title: '合影', index: 0, raw_text: text })
  await send(path + query, 'PUT', { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'opening', title: '片头', selected: false, span: { start: 0, end: Array.from(first).length } },
      { id: 'group', title: '甲组', span: { start: Array.from(first).length, end: Array.from(text).length } }] })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await button('批量提取对象').click()
  await button('提取所选（1 场）').click()
  await page.getByRole('article', { name: '老李 · 待采用' }).waitFor()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '老李')
  const li = page.getByLabel('选择甲组 · 老李')
  const pendingStage = Promise.withResolvers()
  const releaseStage = Promise.withResolvers()
  await page.route('**/candidate-edits?*', async route => {
    pendingStage.resolve()
    await releaseStage.promise
    await route.continue()
  }, { times: 1 })
  const applying = chooseMemberReference(page, '甲组 · 老李', '已有角色')
  await pendingStage.promise
  const status = page.locator('.storyboard-status')
  await status.getByText('正在暂存').waitFor({ timeout: 3000 })
  const locked = await Promise.all([li, button('确认选用'), page.getByLabel('甲组 · 老李的故事身份')].map(control => control.isDisabled()))
  releaseStage.resolve()
  await applying
  assert.deepEqual(locked, [true, true, true])
  await status.getByText('已暂存', { exact: true }).waitFor()
  const selected = page.waitForResponse(response => response.url().includes('/candidate-edits?'))
  await li.uncheck()
  assert.ok((await selected).ok())
  const search = page.getByRole('textbox', { name: '搜索跨场对象' })
  assert.equal(await search.count(), 1)
  await search.fill('未命中')
  await page.getByText('没有匹配的对象').waitFor()
  await button('筛选外 2').click()
  assert.equal(await search.inputValue(), '')
  await search.fill('小张')
  await button('筛选外 1').waitFor()
  assert.equal(await page.getByRole('article').count(), 1)
  await button('确认采用（2）').click()
  await page.getByText('已采用 2 · 未采用 1').waitFor()
  assert.equal(await page.getByText('待核对 0', { exact: true }).count(), 1)
  const state = await send(path + query)
  assert.deepEqual(state.contexts.group.objects.map(item => item.name).sort(), ['小张', '阿霞'])
  await page.getByLabel('处理状态').click()
  await page.getByText('待采用', { exact: true }).last().click()
  await page.getByText('没有匹配的对象').waitFor()
  const stage = button('暂存修改')
  assert.equal(await stage.count(), 0)
  await search.fill('')
  const selectedAgain = page.waitForResponse(response => response.url().includes('/candidate-edits?'))
  await li.check()
  assert.ok((await selectedAgain).ok())
  const deselected = page.waitForResponse(response => response.url().includes('/candidate-edits?'))
  await li.uncheck()
  assert.ok((await deselected).ok())
  await page.reload()
  await selectObjectGroup(page, '老李')
  await li.waitFor()
  assert.ok(!await li.isChecked())
  await li.check()
  await page.getByRole('article', { name: '甲组 · 老李' }).getByRole('img', { name: '已有角色' }).waitFor()
  assert.deepEqual((await send(path + query)).contexts.group.objects, state.contexts.group.objects)
  await page.getByLabel('处理状态').click()
  await page.getByText('全部状态', { exact: true }).last().click()
  await selectObjectGroup(page, '小张')
  await button('甲组 · 小张的更多操作').click()
  await page.getByRole('menuitem', { name: '加入身份操作' }).click()
  await chooseMemberReference(page, '甲组 · 小张', '已有角色')
  assert.ok(await page.getByText('已采用对象有未提交修改，不能暂存。').isVisible())
  assert.equal(await stage.count(), 0)
  assert.match(await status.innerText(), /未保存修改/)
  await button('甲组 · 小张的更多操作').click()
  await page.getByRole('menuitem', { name: '退出身份操作' }).click()
  assert.equal(await stage.count(), 0)
  assert.match(await status.innerText(), /未保存修改/)
  const marks = page.getByRole('navigation', { name: '对象分组' }).getByText('未保存修改', { exact: true })
  await selectObjectGroup(page, '阿霞')
  await chooseMemberReference(page, '甲组 · 阿霞', '换装参考')
  assert.equal(await marks.count(), 2)
  const clearReference = async name => {
    await page.getByRole('article', { name }).getByRole('button', { name: /^更多操作：/ }).click()
    await page.getByRole('menuitem', { name: '清除关联' }).click()
  }
  await selectObjectGroup(page, '老李')
  await clearReference('甲组 · 老李')
  await chooseMemberReference(page, '甲组 · 老李', '已有角色')
  await status.getByText('未保存修改').waitFor()
  assert.equal(await marks.count(), 2)
  await selectObjectGroup(page, '阿霞')
  await clearReference('甲组 · 阿霞')
  assert.equal(await marks.count(), 1)
  await selectObjectGroup(page, '小张')
  const other = await device()
  await other.goto(page.url())
  await other.getByRole('button', { name: '接管编辑', exact: true }).click()
  await button('接管编辑').waitFor()
  const writes = []
  page.on('request', request => {
    if (request.method() !== 'GET' && request.url().includes('/storyboard-drafts/') && !request.url().includes('/editor')) writes.push(request.url())
  })
  await search.fill('老李')
  assert.ok(await li.isDisabled())
  assert.equal(await page.getByRole('article').count(), 1)
  await button('返回').click()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '老李')
  await li.waitFor()
  assert.ok(await li.isDisabled())
  await search.fill('小张')
  await button('核对未保存输入').click()
  await page.getByText(/小张.*已有角色/).last().waitFor()
  await button('核对未保存输入').click()
  assert.deepEqual(writes, [])
  let taken = false
  page.on('request', request => {
    if (request.url().includes('/editor?') && request.postDataJSON()?.action === 'take') taken = true
  })
  let failed = false
  await page.route('**/storyboard-drafts/' + id.replaceAll('-', '') + '?*', route => {
    if (!taken || failed) return route.continue()
    failed = true
    return route.abort()
  })
  await button('接管编辑').click()
  await other.getByRole('button', { name: '接管编辑', exact: true }).waitFor()
  await button('接管编辑').waitFor({ state: 'hidden' })
  await button('选用').waitFor()
  assert.ok(failed)
  assert.equal(await search.inputValue(), '小张')
  assert.equal(await stage.count(), 0)
  assert.deepEqual((await send(path + query)).contexts.group.objects, state.contexts.group.objects)
  const changeReference = name => chooseMemberReference(page, '甲组 · 小张', name)
  assert.equal(await page.getByRole('article', { name: '甲组 · 小张' }).getByRole('checkbox').count(), 0)
  await changeReference('已有角色')
  const joint = button('保存并采用（1）')
  assert.ok(await joint.isEnabled())
  const staged = (await send(path + query)).candidate_edits
  await button('保存选项').press('Enter')
  await page.getByRole('menuitem', { name: '仅保存修改' }).press('Enter')
  await button('确认采用（1）').waitFor()
  await page.reload()
  await search.fill('')
  await selectObjectGroup(page, '老李')
  await li.waitFor()
  assert.ok(await li.isChecked())
  const saved = await send(path + query)
  assert.deepEqual(saved.candidate_edits, staged)
  assert.equal(saved.contexts.group.objects.length, 2)
  assert.equal(saved.contexts.group.objects.find(row => row.name === '小张').asset_id, 'object-browser-character')
  await selectObjectGroup(page, '小张')
  await changeReference('换装参考')
  await search.fill('小张')
  await button('筛选外 1').waitFor()
  const pending = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/cross-scene-objects?*', async route => {
    pending.resolve()
    await release.promise
    await route.abort()
  }, { times: 1 })
  await joint.click()
  await pending.promise
  const disabled = await joint.isDisabled()
  release.resolve()
  assert.ok(disabled)
  await page.getByRole('button', { name: /刷\s*新/ }).waitFor()
  // 选中项被筛选隐藏时，主图替换仍应定位到该成员，整批决定保留待修复。
  const images = studio + '/entities/character/object-browser-character/images'
  await send(images + '/' + (await send(images)).items[0].id, 'PATCH', { file_id: 'costume-image' })
  const rejected = page.waitForResponse(response => response.url().includes('/cross-scene-objects?') &&
    response.request().method() === 'POST')
  await joint.click()
  assert.equal((await rejected).status(), 409)
  await li.and(page.locator(':focus')).waitFor({ timeout: 5000 })
  assert.ok(await page.getByText('待核对 1', { exact: true }).isVisible())
  assert.ok(await li.isChecked())
  assert.ok(await joint.isDisabled())
  const unchanged = await send(path + query)
  assert.equal(unchanged.revision, saved.revision)
  assert.deepEqual(unchanged.contexts, saved.contexts)
  assert.deepEqual(unchanged.candidate_edits, staged)
  const cleared = page.waitForResponse(response => response.url().includes('/candidate-edits?'))
  await button('仅用文字').click()
  assert.ok((await cleared).ok())
  await button('仅用文字').waitFor({ state: 'hidden' })
  const corrected = await send(path + query)
  assert.deepEqual(corrected.contexts, saved.contexts)
  const attempts = []
  await page.route('**/cross-scene-objects?*', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length > 1) return route.continue()
    const committed = await route.fetch()
    assert.ok(committed.ok())
    await route.abort()
  })
  await joint.click()
  await page.getByText('已采用 3 · 未采用 0').waitFor({ timeout: 6000 })
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  assert.ok(await button('确认采用').isDisabled())
  const both = await send(path + query)
  assert.equal(both.revision, corrected.revision + 1)
  assert.equal(both.contexts.group.objects.find(row => row.name === '小张').asset_id, 'costume-character')
  assert.equal(both.contexts.group.objects.find(row => row.name === '老李').asset_id, null)
} catch (error) {
  console.error(await page.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
