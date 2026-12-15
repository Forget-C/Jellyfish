import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-appearance-', port: 5095, apiPort: 9095,
  env: { CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
let editor
const request = async (url, method = 'GET', body) => {
  const headers = { 'Content-Type': 'application/json' }
  if (editor) headers['X-Storyboard-Window'] = editor
  const response = await fetch(url, { method, headers, body: JSON.stringify(body) })
  assert.ok(response.ok, response.status + ' ' + await response.clone().text())
  return (await response.json()).data
}
const page = await device()
page.on('request', request => { editor = request.headers()['x-storyboard-window'] || editor })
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
  const draft = await request(path + query, 'PUT', { revision: 0, stage: 'configure', scenes, name: '形象验证',
    source_version: createHash('sha256').update(raw).digest('hex') })
  const add = (revision, scene_id, story) => request(path + '/context' + query, 'PUT', {
    revision, scope: 'object', scene_id, object_action: 'add', object_id: 'lin', object_kind: 'character',
    object_name: '林渡', choices: { lin: null }, story_ids: story ? { lin: story } : {},
  })
  const first = await add(draft.revision, '0')
  const story = first.contexts['0'].objects[0].id
  await add(first.revision, '1', story)
  const button = name => page.getByRole('button', { name, exact: true })
  const detail = page.getByRole('region', { name: '对象详情' })
  const select = detail.getByRole('combobox', { name: '形象', exact: true })
  const choose = async label => {
    await select.click()
    await page.getByText(label, { exact: true }).last().click()
  }
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByRole('button', { name: /^形象验证/ }).click()
  }
  const saved = async check => {
    for (let i = 0; i < 50; i++) {
      const now = await read()
      if (check(now)) return now
      await delay(100)
    }
    assert.fail('重读草稿未找到已保存的形象修改')
  }
  await open()
  await button('查看林渡详情').click()
  await detail.getByText('默认形象').waitFor({ timeout: 3000 })
  await choose('新建形象')
  const field = detail.getByRole('textbox', { name: '形象名称' })
  await field.fill('少年')
  await field.press('Enter')
  const created = await saved(state => state.contexts['0'].objects[0].appearance_id !== 'default')
  const young = created.contexts['0'].objects[0].appearance_id
  assert.equal(created.appearances[story][young].name, '少年')
  assert.equal(created.contexts['1'].objects[0].appearance_id, 'default')
  await button('返回对象列表').click()
  await button('查看场次 · 乙场').click()
  await button('查看林渡详情').click()
  const profile = detail.getByRole('textbox', { name: '形象描述' })
  assert.equal(await profile.inputValue(), '')
  await choose('少年')
  await saved(state => state.contexts['1'].objects[0].appearance_id === young)
  await button('返回对象列表').click()
  await button('全场对象管理').click()
  await page.getByRole('article', { name: '甲场 · 林渡' }).getByText('林渡', { exact: true }).click()
  await detail.getByText('少年', { exact: true }).waitFor()
  await profile.fill('少年短发')
  await saved(state => state.appearances[story][young].description === '少年短发')
  await button('重命名形象').click()
  await field.fill('少年时期')
  await field.press('Enter')
  await saved(state => state.appearances[story][young].name === '少年时期')
  await open()
  await button('查看场次 · 乙场').click()
  await button('查看林渡详情').click()
  await detail.getByText('少年时期', { exact: true }).waitFor()
  assert.equal(await profile.inputValue(), '少年短发')
  await choose('默认形象')
  const final = await saved(state => state.contexts['1'].objects[0].appearance_id === 'default')
  assert.equal(final.contexts['0'].objects[0].appearance_id, young)
  assert.equal(final.contexts['1'].objects[0].story_id, story)
  const both = await add(final.revision, '0', story)
  assert.deepEqual(both.contexts['0'].objects.map(row => row.appearance_id), [young, 'default'])
  const duplicate = await fetch(path + '/context' + query, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Storyboard-Window': editor },
    body: JSON.stringify({ revision: both.revision, scope: 'object', scene_id: '0', object_action: 'refresh',
      object_id: story, appearance_id: 'default', choices: { [story]: null } }),
  })
  assert.equal(duplicate.status, 409)
  assert.match((await duplicate.json()).message, /相同形象/)
  assert.deepEqual((await read()).contexts, both.contexts)
} catch (error) {
  console.error(output, await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
