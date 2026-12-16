import { timeoutAfterWrite } from './storyboardObjectMenu.mjs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-formal-', port: 4973, apiPort: 8973,
  env: { CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const request = async (url, method = 'GET', body) => {
  const headers = { 'Content-Type': 'application/json' }
  const response = await fetch(url, { method, headers, body: JSON.stringify(body) })
  assert.ok(response.ok, response.status + ' ' + await response.clone().text())
  return (await response.json()).data
}
const page = await device()
try {
  const raw = '起身。站定。挥手。'
  const chapters = studio + '/chapters'
  await request(chapters, 'POST', { id: 'formal', project_id: 'canvas-project', index: 0, title: '正式修改', raw_text: raw })
  const path = chapters + '/formal/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => request(path + query)
  const scenes = ['甲场', '乙场', '丙场'].map((title, i) => ({
    id: String(i), title, span: { start: i * 3, end: i * 3 + 3 }, predecessor_id: i === 1 ? '0' : null,
  }))
  const draft = await request(path + query, 'PUT', { revision: 0, stage: 'configure', scenes, name: '改稿验证',
    source_version: createHash('sha256').update(raw).digest('hex') })
  await request(path + '/context' + query, 'PUT', { revision: draft.revision, scope: 'object', scene_id: '0',
    object_action: 'add', object_id: 'lin', object_kind: 'character', object_name: '林渡', choices: { lin: null } })
  const button = name => page.getByRole('button', { name, exact: true })
  const description = page.getByRole('region', { name: '对象详情' }).getByLabel('本场描述')
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByRole('button', { name: /^改稿验证/ }).click()
    await button('查看林渡详情').click()
  }
  const saved = async value => {
    for (let i = 0; i < 40; i++) {
      if ((await read()).contexts['0'].objects[0].description === value) return
      await delay(100)
    }
    assert.equal((await read()).contexts['0'].objects[0].description, value)
  }
  await open()
  await description.fill('红衣')
  await saved('红衣')
  assert.equal(await description.inputValue(), '红衣')
  await button('返回对象列表').click()
  await button('全场对象管理').click()
  const writes = '**/cross-scene-objects?*'
  const offline = route => route.request().method() === 'POST' ? route.abort() : route.continue()
  await page.route(writes, offline)
  await description.fill('蓝衣')
  const retry = button('重试保存')
  await retry.waitFor({ timeout: 5000 })
  assert.equal((await read()).contexts['0'].objects[0].description, '红衣')
  await page.unroute(writes, offline)
  const release = Promise.withResolvers()
  await page.route(writes, async route => {
    if (route.request().method() === 'POST') await release.promise
    await route.continue()
  })
  await retry.click()
  try {
    await button('保存中').waitFor({ timeout: 3000 })
    await button('返回').click()
  } finally { release.resolve() }
  await button('全场对象管理').waitFor()
  await saved('蓝衣')
  await page.unroute(writes)
  await button('全场对象管理').click()
  await timeoutAfterWrite(page, 'cross-scene-objects')
  await description.fill('刚输入的蓝衣')
  await button('返回').click()
  await button('全场对象管理').waitFor({ timeout: 4000 })
  await saved('刚输入的蓝衣')
  await button('查看林渡详情').click()
  await description.fill('蓝衣')
  await button('返回对象列表').click()
  await button('全场对象管理').waitFor({ timeout: 4000 })
  await saved('蓝衣')
  await button('全场对象管理').click()
  await page.route(writes, offline)
  await description.fill('待放弃的输入')
  await button('返回').click()
  const leave = page.getByRole('dialog', { name: '有未保存的修改' })
  await leave.getByRole('button', { name: '重试保存' }).waitFor()
  await leave.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await description.inputValue(), '待放弃的输入')
  await button('返回').click()
  await leave.getByRole('button', { name: '放弃修改' }).click()
  await button('全场对象管理').click()
  await description.waitFor()
  assert.equal(await description.inputValue(), '蓝衣')
  await description.fill('仅旧窗口的输入')
  await retry.waitFor()
  await page.unroute(writes, offline)
  const other = await device()
  await other.goto(page.url())
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  assert.ok(await description.isDisabled())
  await page.bringToFront()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await button('核对未保存输入').click()
  await page.getByText(/仅旧窗口的输入/).last().waitFor()
  await button('复制未保存输入').click({ timeout: 4000 })
  await button('正文已复制').waitFor()
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /仅旧窗口的输入/)
  await button('核对未保存输入').click()
  await other.getByRole('region', { name: '对象详情' }).getByLabel('本场描述').fill('新窗口保存的蓝衣')
  await saved('新窗口保存的蓝衣')
  await button('接管编辑').click()
  await button('接管编辑').waitFor({ state: 'hidden' })
  await page.getByRole('textbox', { name: '本场描述', disabled: false }).waitFor()
  assert.equal(await description.inputValue(), '新窗口保存的蓝衣')
  await delay(1100)
  assert.equal((await read()).contexts['0'].objects[0].description, '新窗口保存的蓝衣')
  await other.close()
  await description.fill('蓝衣')
  await saved('蓝衣')
  await open()
  assert.equal(await description.inputValue(), '蓝衣')
  await button('返回对象列表').click()
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 0 })
  await button('生成分镜（3 场）').click()
  await page.getByRole('navigation', { name: '场次进度' }).waitFor()
  await button('拍摄准备').click()
  await button('查看场次 · 甲场').click()
  await button('查看林渡详情').click()
  const before = await read()
  assert.deepEqual(before.waiting_scene_ids, ['1'])
  await description.fill('白衣')
  await delay(1200)
  assert.equal((await read()).revision, before.revision)
  const save = button('保存修改')
  await save.click()
  const modal = page.getByRole('dialog', { name: '核对改稿影响' })
  for (const text of ['直接影响 · 甲场', '依赖后场 · 乙场', '撤销等待授权 · 乙场', '保留成果 · 丙场']) {
    await modal.getByText(text).waitFor()
  }
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await modal.waitFor({ state: 'hidden' })
  assert.equal(await description.inputValue(), '白衣')
  await description.fill('蓝衣')
  assert.ok(await save.isDisabled())
  assert.deepEqual((await read()).waiting_scene_ids, ['1'])
  await button('返回对象列表').click()
  await button('更多操作：林渡').click()
  await page.getByRole('menuitem', { name: '删除对象' }).click()
  const deletion = page.getByRole('dialog', { name: /删除对象 · 甲场 · 林渡/ })
  for (const text of ['直接影响 · 甲场', '依赖后场 · 乙场', '撤销等待授权 · 乙场', '保留成果 · 丙场']) {
    await deletion.getByText(text).waitFor()
  }
  await deletion.getByRole('button', { name: /取.*消/ }).click()
  assert.deepEqual((await read()).waiting_scene_ids, ['1'])
  await button('查看林渡详情').click()
  await description.fill('黑衣')
  await save.click()
  await modal.getByRole('button', { name: '确认改稿' }).click()
  await saved('黑衣')
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 100 })
  await page.reload()
  await button('查看林渡详情').click()
  assert.equal(await description.inputValue(), '黑衣')
  const after = await read()
  assert.deepEqual(after.waiting_scene_ids, [])
  assert.deepEqual(after.retained_scene_ids, ['2'])
  assert.equal(after.runs[0].task_id, before.runs.find(run => run.scene_id === '2').task_id)
} catch (error) {
  console.error(output, await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
