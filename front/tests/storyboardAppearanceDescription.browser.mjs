import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-description07-', port: 5107, apiPort: 9107,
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
    object_name: story ? '林医生' : '林渡', choices: { lin: null }, story_ids: story ? { lin: story } : {},
  })
  const first = await add(draft.revision, '0')
  const story = first.contexts['0'].objects[0].id
  await add(first.revision, '1', story)
  const button = name => page.getByRole('button', { name, exact: true })
  const detail = page.getByRole('region', { name: '对象详情' })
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
  await page.getByRole('article', { name: '林渡 · 已确认' }).getByText('暂无描述', { exact: true }).waitFor()
  await button('查看林渡详情').click()
  assert.equal(await button('定位依据').count(), 0)
  const shared = detail.getByRole('textbox', { name: '形象描述' })
  const local = detail.getByRole('textbox', { name: '本场描述' })
  const sharing = button('共享 2 场')
  await sharing.click({ timeout: 3000 })
  const scenesList = page.getByRole('region', { name: '共享场次' })
  await scenesList.getByText('甲场').waitFor()
  await scenesList.getByText('乙场').waitFor()
  await sharing.click()
  await shared.fill('短发，左眉有痣')
  await local.fill('撑着伞')
  await saved(state => state.appearances[story]?.default?.description === '短发，左眉有痣' &&
    state.contexts['0'].objects[0].description === '撑着伞')
  await button('返回对象列表').click()
  await button('全场对象管理').click()
  const second = page.getByRole('article', { name: '乙场 · 林医生' })
  await second.getByText('短发，左眉有痣', { exact: true }).waitFor({ timeout: 3500 })
  await second.getByText('林医生', { exact: true }).click()
  assert.equal(await shared.inputValue(), '短发，左眉有痣')
  assert.equal(await local.inputValue(), '')
  await button('返回').click()
  await button('查看场次 · 乙场').click()
  const card = page.getByRole('article', { name: '林医生 · 已确认' })
  await card.getByText('短发，左眉有痣', { exact: true }).waitFor({ timeout: 3000 })
  await button('查看林医生详情').click()
  await local.fill('快步进门')
  await saved(state => state.contexts['1'].objects[0].description === '快步进门')
  await button('返回对象列表').click()
  await card.getByText('快步进门', { exact: true }).waitFor()
  assert.equal(await card.getByText('短发，左眉有痣').count(), 0)
  await open()
  await button('生成分镜（3 场）').click()
  await page.getByRole('navigation', { name: '场次进度' }).waitFor()
  await page.getByRole('strong').filter({ hasText: '3/3' }).waitFor()
  await button('拍摄准备').click()
  await button('查看场次 · 乙场').click()
  await button('查看林医生详情').click()
  const before = await read()
  await shared.fill('长发')
  await local.fill('缓缓进门')
  await shared.fill('短发，左眉有痣')
  await local.fill('快步进门')
  assert.ok(await button('保存修改').isDisabled())
  assert.deepEqual((await read()).object_impact, before.object_impact)
  await shared.fill('长发')
  await button('保存修改').click()
  const modal = page.getByRole('dialog', { name: '核对改稿影响' })
  await modal.getByText('成员 · 乙场 · 林医生').waitFor()
  await modal.getByText('直接影响 · 甲场、乙场').waitFor()
  await modal.getByText('保留成果 · 丙场').waitFor()
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await button('返回对象列表').click()
  await button('放弃修改').click()
  assert.deepEqual((await read()).object_impact, before.object_impact)
  await button('查看林医生详情').click()
  assert.equal(await shared.inputValue(), '短发，左眉有痣')
  await shared.fill('')
  await button('保存修改').click()
  await modal.getByRole('button', { name: '确认改稿' }).click()
  const after = await saved(state => state.retained_scene_ids.length === 1)
  assert.deepEqual(after.retained_scene_ids, ['2'])
  assert.deepEqual(after.contexts, before.contexts)
  assert.equal(after.appearances[story].default.description, '')
  await page.reload()
  await button('查看林医生详情').click()
  assert.equal(await shared.inputValue(), '')
  assert.equal(await local.inputValue(), '快步进门')
} catch (error) {
  console.error(output, await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
