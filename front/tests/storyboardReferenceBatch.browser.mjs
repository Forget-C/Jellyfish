import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reference-batch-', port: 4874, apiPort: 8874,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  let editor
  page.on('request', req => { editor = req.headers()['x-storyboard-window'] || editor })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: editor ? { 'X-Storyboard-Window': editor } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const chapters = studio + '/chapters'
  const path = chapters + '/reference-batch/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。小张。小李。', '乙组。小张。', ...Array(3).fill('甲组。小张。')]
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'reference-batch', project_id: 'canvas-project', index: 0, title: '批量参考', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 6; i++) await delay(150)
  const before = await send(review)
  const rows = before.items.filter(row => row.candidate.name === '小张')
  const story = rows[0].candidate.id
  const staged = await send(path + '/candidate-edits' + query, { revision: before.revision,
    changes: Object.fromEntries(rows.map((row, index) => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { story_id: story, selected: index !== 4 } } }])) }, 'PUT')
  await send(review, { revision: staged.revision, decisions: Object.fromEntries(rows.slice(0, 3).map((row, index) =>
    [row.candidate.id, { task_id: row.task_id, story_id: story, ...(index === 0
      ? { asset_id: 'costume-character', image_file_id: 'costume-image' } : {}) }])) })
  const read = () => send(path + query)
  await send(studio + '/entities/character', { id: 'coat', name: '大衣', project_id: 'canvas-project' })
  await send(studio + '/entities/character/coat/images', { file_id: 'costume-image', is_primary: true })
  const initial = await read()
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await page.getByRole('navigation', { name: '场次范围' }).getByRole('checkbox', { name: '全选' }).click()
  await button('已选 0/5').waitFor()
  await button('全场对象管理').click()
  await button('已确认 3/6').waitFor()
  await button('筛选').click()
  await page.getByLabel('所属场次').click()
  await page.getByText('场景4', { exact: true }).last().click()
  await page.keyboard.press('Escape')
  const panel = page.getByRole('dialog', { name: '批量配置参考' })
  const configure = async name => {
    await button('批量配置参考').click({ timeout: 4000 })
    await page.getByRole('menuitem', { name: '选用项目参考' }).click({ timeout: 3000 })
    await panel.getByLabel('项目参考').click()
    await page.getByText(name, { exact: true }).last().click()
  }
  await configure('已有角色')
  assert.ok(await panel.getByRole('radio', { name: '全组' }).isChecked())
  await panel.getByRole('radio', { name: '仅未配置参考的对象' }).check()
  await panel.getByText('新增 4 · 替换 0 · 暂不可处理 0').waitFor()
  await panel.getByText('场次明细').click()
  await panel.getByText('场景1', { exact: true }).waitFor()
  const failedSave = page.waitForEvent('requestfailed', req => req.method() === 'POST' && req.url().includes('/cross-scene-objects?'))
  await page.route('**/cross-scene-objects?*', route => route.request().method() === 'POST' ? route.abort() : route.continue())
  await button('应用到 4 个对象').click()
  await failedSave
  await page.unroute('**/cross-scene-objects?*')
  await panel.waitFor({ state: 'hidden' })
  await button('重试保存').waitFor()
  assert.deepEqual((await read()).contexts, initial.contexts)
  const references = async () => (await send(review)).items.filter(row => row.candidate.name === '小张').map(row => row.asset_id)
  assert.deepEqual(await references(), ['costume-character', null, null, 'object-browser-character', 'object-browser-character'])
  await button('返回').click()
  const exit = page.getByRole('dialog', { name: '有未保存的修改' })
  await exit.getByRole('button', { name: '继续编辑' }).click({ timeout: 4000 })
  const formal = page.getByRole('article', { name: '场景1 · 小张' })
  await formal.getByRole('img', { name: '已有角色' }).waitFor()
  for (const action of [button('场次划分'), button('关闭')]) {
    await action.click()
    await exit.getByRole('button', { name: '继续编辑' }).click()
    await exit.waitFor({ state: 'hidden' })
    await formal.getByRole('img', { name: '已有角色' }).waitFor()
  }
  await formal.getByText('小张', { exact: true }).click()
  await button('场景1 · 小张的更多操作').click()
  await page.getByRole('menuitem', { name: '前往本场' }).click()
  await exit.getByRole('button', { name: '继续编辑' }).click()
  await page.getByRole('heading').getByRole('button', { name: '小张' }).click()
  await button('返回').click()
  await exit.getByRole('button', { name: '放弃修改' }).click()
  await button('全场对象管理').click()
  await button('已确认 3/6').waitFor()
  assert.deepEqual(await references(), ['costume-character', null, null, 'object-browser-character', 'object-browser-character'])
  await configure('已有角色')
  await panel.getByText('全组', { exact: true }).click()
  await panel.getByText('新增 2 · 替换 1 · 暂不可处理 0 · 无需修改 2').waitFor()
  await panel.getByRole('button', { name: /取.*消/ }).click()
  await panel.waitFor({ state: 'hidden' })
  await configure('大衣')
  await panel.getByText('全组', { exact: true }).click({ timeout: 3000 })
  await panel.getByText('新增 2 · 替换 3 · 暂不可处理 0').waitFor()
  await button('应用到 5 个对象').click()
  await panel.waitFor({ state: 'hidden' })
  await button('已确认 3/6').waitFor()
  assert.deepEqual(await references(), Array(5).fill('coat'))
  await configure('已有角色')
  await panel.getByRole('radio', { name: '自选成员' }).check()
  assert.ok(await button('应用到 0 个对象').isDisabled())
  await panel.getByRole('checkbox', { name: '场景4' }).check()
  await panel.getByRole('button', { name: /取.*消/ }).click()
  await panel.waitFor({ state: 'hidden' })
  assert.deepEqual(await references(), Array(5).fill('coat'))
  await configure('已有角色')
  await panel.getByRole('radio', { name: '自选成员' }).check()
  await panel.getByRole('checkbox', { name: '场景4' }).check()
  await panel.getByRole('checkbox', { name: '场景1' }).check()
  await panel.getByText('新增 0 · 替换 2 · 暂不可处理 0').waitFor()
  await button('应用到 2 个对象').click()
  await panel.waitFor({ state: 'hidden' })

  await button('已确认 3/6').waitFor()
  assert.deepEqual(await references(), ['coat', 'object-browser-character', 'coat', 'coat', 'object-browser-character'])
  const final = await send(review)
  assert.equal(final.items.find(row => row.candidate.name === '小李').asset_id, null)
  assert.equal(final.items.find(row => row.scene_id === 's4').selected, false)

  const menu = name => page.getByRole('menuitem', { name, exact: true })
  const reuse = page.getByRole('dialog', { name: '复用本组参考' })
  const apply = async (source, target, look) => {
    await reuse.getByRole('radio', { name: '自选成员' }).check()
    await reuse.getByText(look, { exact: true }).waitFor()
    assert.equal(await reuse.getByRole('checkbox', { name: source }).count(), 0)
    await reuse.getByRole('checkbox', { name: target }).check()
    await button('应用到 1 个对象').click()
    await reuse.waitFor({ state: 'hidden' })
  }
  await button('批量配置参考').click()
  await page.getByText('复用本组参考', { exact: true }).hover()
  await menu('大衣').click()
  await apply('场景0', '场景1', '大衣')
  await button('已确认 3/6').waitFor()
  assert.deepEqual(await references(), ['coat', 'coat', 'coat', 'coat', 'object-browser-character'])
  await button('批量配置参考').click()
  await page.getByText('复用本组参考', { exact: true }).hover()
  await menu('已有角色').click()
  await apply('场景4', '场景3', '已有角色')
  assert.deepEqual(await references(), ['coat', 'coat', 'coat', 'object-browser-character', 'object-browser-character'])

  const clear = page.getByRole('dialog', { name: '批量清除参考' })
  const prepareClear = async () => {
    await button('批量配置参考').click({ timeout: 4000 })
    await menu('清除参考').click()
    assert.ok(await button('清除 0 个对象的参考').isDisabled())
    for (const name of ['场景2', '场景4']) await clear.getByRole('checkbox', { name }).check()
    await clear.getByText('第 3 场 · 场景2', { exact: false }).waitFor()
    await clear.getByText('第 5 场 · 场景4', { exact: false }).waitFor()
  }
  const beforeClear = await send(review)
  await prepareClear()
  await clear.getByRole('button', { name: /取.*消/ }).click()
  await clear.waitFor({ state: 'hidden' })
  assert.deepEqual(await send(review), beforeClear)
  await prepareClear()
  await button('清除 2 个对象的参考').click()
  await clear.waitFor({ state: 'hidden' })
  await button('已确认 3/6').waitFor()
  assert.deepEqual(await references(), ['coat', 'coat', null, 'object-browser-character', null])
  const member = page.getByRole('article', { name: '场景1 · 小张' })
  await member.getByRole('button', { name: /^更多操作：/ }).click()
  await menu('清除关联').click()
  await member.getByRole('img', { name: '大衣' }).waitFor({ state: 'hidden' })
  await button('已确认 3/6').waitFor()
  await button('返回').click()
  await button('全场对象管理').click()
  await button('已确认 3/6').waitFor()
  assert.deepEqual(await references(), ['coat', null, null, 'object-browser-character', null])
  const reopened = await send(review)
  const preserved = data => data.items.map(row => [row.story_id, row.candidate.name, row.candidate.description, row.adopted, row.selected])
  assert.deepEqual(preserved(reopened), preserved(final))
  assert.deepEqual(reopened.assets, final.assets)
  // 离开时等待正式修改保存，不改变候选的确认状态。
  await page.getByRole('article', { name: '场景0 · 小张' }).getByRole('button', { name: /^更多操作：/ }).click()
  await menu('清除关联').click()
  await button('拍摄准备').click()
  await button('全场对象管理').waitFor()
  assert.deepEqual(await references(), [null, null, null, 'object-browser-character', null])
  assert.deepEqual(preserved(await send(review)), preserved(final))
  // 已暂存的候选在失败重试期间仍可恢复，离开请求等待本次写入结束。
  await button('全场对象管理').click()
  const pendingMember = page.getByRole('article', { name: '场景3 · 小张' })
  const clearCandidate = async () => {
    await pendingMember.getByRole('button', { name: /^更多操作：/ }).click()
    await menu('清除关联').click()
  }
  await page.route('**/candidate-edits?*', route => route.abort(), { times: 1 })
  await clearCandidate()
  const status = page.locator('.storyboard-status')
  await status.getByText('暂存失败').waitFor({ timeout: 4000 })
  await button('返回').click()
  const failed = page.getByRole('dialog', { name: '暂存失败' })
  await failed.getByRole('button', { name: '继续编辑' }).click()
  await failed.waitFor({ state: 'hidden' })
  assert.equal((await references())[3], 'object-browser-character')
  const release = Promise.withResolvers()
  await page.route('**/candidate-edits?*', async route => {
    await release.promise
    await route.continue()
  }, { times: 1 })
  await status.getByRole('button', { name: '重试暂存' }).click()
  await status.getByText('正在暂存').waitFor()
  await button('返回').click()
  assert.equal(await button('全场对象管理').count(), 0)
  release.resolve()
  await button('全场对象管理').waitFor()
  assert.equal((await references())[3], null)
  await button('全场对象管理').click()
  await button('筛选（1）').click()
  await button('重置筛选').click()
  await page.keyboard.press('Escape')
  await button('批量配置参考').click()
  const chooseCoat = async () => {
    await panel.getByLabel('项目参考').click()
    await page.getByText('大衣', { exact: true }).last().click()
  }
  const moveLast = async story_id => send(path + '/candidate-edits' + query, {
    revision: (await read()).revision,
    changes: { s4: { task_id: rows[4].task_id, items: { [rows[4].candidate.id]: { story_id } } } },
  }, 'PUT')
  await chooseCoat()
  await moveLast(rows[4].candidate.id)
  await button('应用到 5 个对象').click()
  await panel.getByText(/请重新核对.*场景4/).waitFor({ timeout: 4500 })
  assert.deepEqual(await references(), [null, null, null, null, null])
  await button('应用到 4 个对象').waitFor()
  await moveLast(story)
  await button('应用到 4 个对象').click()
  await panel.getByText(/请重新核对.*分组成员已变化/).waitFor()
  await button('应用到 4 个对象').click()
  await panel.waitFor({ state: 'hidden' })
  await button('已确认 3/6').waitFor()
  assert.deepEqual(await references(), ['coat', 'coat', 'coat', 'coat', null])
  await send(path + '/candidate-edits' + query, {
    revision: (await read()).revision,
    changes: { s3: { task_id: rows[3].task_id, items: { [rows[3].candidate.id]: { story_id: rows[3].candidate.id } } } },
  }, 'PUT')
  assert.equal((await references())[3], 'coat')
  await configure('已有角色')
  await panel.getByText('全组', { exact: true }).click()
  const roleImages = studio + '/entities/character/object-browser-character/images'
  const slot = (await send(roleImages)).items[0]
  await send(roleImages + '/' + slot.id, { file_id: 'costume-image' }, 'PATCH')
  await panel.getByRole('button', { name: /应用到/ }).click()
  await panel.getByText(/请重新核对.*参考图已变化/).waitFor()
  assert.deepEqual(await references(), ['coat', 'coat', 'coat', 'coat', null])
  await panel.getByRole('button', { name: /取.*消/ }).click()
  await panel.waitFor({ state: 'hidden' })
  await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: /小李/ }).click()
  assert.equal(await button('批量配置参考').count(), 0)
  assert.equal((await send(review)).items.find(row => row.scene_id === 's3').story_id, rows[3].candidate.id)
} finally { await cleanup() }
