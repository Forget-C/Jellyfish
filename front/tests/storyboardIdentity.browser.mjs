import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-story-identity-', port: 4814, apiPort: 8814,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
let editor
const request = async (url, method = 'GET', body) => {
  const headers = { 'Content-Type': 'application/json' }
  if (editor) headers['X-Storyboard-Window'] = editor
  const response = await fetch(url, { method, headers, body: JSON.stringify(body) })
  assert.ok(response.ok, response.status + ' ' + await response.clone().text())
  return (await response.json()).data
}
try {
  const parts = ['序。', '甲组。青衣。小双。', '转身。', '起身。', '前门的阿同拿着信封。后门的阿同。']
  const text = parts.join('')
  const chapters = studio + '/chapters'
  await request(chapters, 'POST', { id: 'identity', project_id: 'canvas-project', index: 0, title: '身份', raw_text: text })
  const id = crypto.randomUUID()
  const path = chapters + '/identity/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const read = () => request(path + query)
  let end = 0
  const scenes = parts.map((part, i) => ({ id: 's' + i, title: '第' + (i + 1) + '场', selected: true,
    span: { start: end, end: end += part.length } }))
  const draft = await request(path + query, 'PUT', { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') })
  await request(path + '/object-batch' + query, 'POST', { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: { s1: null, s4: null } })
  const review = path + '/cross-scene-objects' + query
  let rows
  for (let i = 0; i < 80; i++) {
    rows = await request(review)
    if (rows.items.length === 5) break
    await delay(150)
  }
  assert.equal(rows.items.length, 5)
  const pending = rows.items.find(row => row.candidate.name === '青衣')
  const target = rows.items.find(row => row.candidate.excerpt === '前门的阿同')
  await request(path + '/candidate-edits' + query, 'PUT', { revision: rows.revision, changes: {
    s1: { task_id: pending.task_id, items: { [pending.candidate.id]: { story_id: target.candidate.id } } },
  } })
  rows = await request(review)
  assert.equal(rows.items.find(row => row.candidate.id === pending.candidate.id).story_id, target.candidate.id)
  const chosen = rows.items.filter(row => row.candidate.excerpt !== '后门的阿同')
  await request(review, 'POST', { revision: rows.revision, decisions: Object.fromEntries(chosen.map(({ task_id, candidate }) =>
    [candidate.id, { task_id, story_id: candidate.id, asset_id: candidate.name === '阿同' ? 'object-browser-character' : null,
      image_file_id: candidate.name === '阿同' ? 'object-browser-image' : null }])) })
  const original = (await read()).contexts
  const actor = original.s4.objects.find(item => item.kind === 'character')
  const page = await device()
  await page.setViewportSize({ width: 1440, height: 900 })
  page.setDefaultNavigationTimeout(30000)
  page.on('request', req => { editor = req.headers()['x-storyboard-window'] || editor })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=identity&draft=' + id + '&step=configure')
  await button('查看场次 · 第2场').click()
  await button('查看青衣详情').click()
  const chooseIdentity = async name => {
    await page.getByLabel(name + '的故事身份').click()
    assert.equal(await page.getByText(/第5场 · 信封/).count(), 0)
    await page.getByText('第5场 · 阿同', { exact: true }).last().click()
  }
  await chooseIdentity('青衣')
  await button('保存修改').click()
  await button('查看青衣详情').waitFor()
  const linked = (await read()).contexts
  assert.deepEqual(linked.s4, original.s4)
  assert.deepEqual(linked.s1.objects[0], { ...original.s1.objects[0], story_id: actor.id })
  const [first, second] = linked.s1.objects
  const invalid = async story => request(path + '/context' + query, 'PUT', {
    revision: (await read()).revision, scope: 'object', scene_id: 's1', object_id: second.id, object_action: 'refresh',
    choices: { [second.id]: null }, story_ids: { [second.id]: story },
  })
  await assert.rejects(invalid(actor.id), /409/)
  await assert.rejects(invalid(original.s4.objects.find(item => item.kind !== 'character').id), /422/)
  await button('查看小双详情').click()
  await chooseIdentity('小双')
  assert.ok(await button('保存修改').isDisabled())
  await button('定位青衣').click()
  await button('放弃修改').click()
  await page.getByLabel('青衣的项目参考').click()
  await page.getByText('换装参考', { exact: true }).last().click()
  await button('保存修改').click()
  await button('查看青衣详情').waitFor()
  const changed = (await read()).contexts
  assert.deepEqual(changed.s1.objects, [{ ...first, asset_id: 'costume-character', image_file_id: 'costume-image' }, second])
  assert.deepEqual(changed.s4, original.s4)
  const open = button('查看青衣详情')
  await page.getByRole('checkbox', { name: '全选' }).click()
  await page.getByText('已选 0/5').waitFor()
  await open.focus()
  const cross = button('全场对象管理')
  assert.ok((await cross.boundingBox()).y > (await button('添加对象').boundingBox()).y)
  await cross.click()
  const groups = page.getByRole('navigation', { name: '对象分组' })
  await groups.getByRole('button', { name: /青衣.*2 场.*已确认身份/ }).waitFor()
  assert.equal(await groups.getByRole('img').count(), 0)
  await selectObjectGroup(page, '青衣')
  assert.equal(await page.getByRole('article').count(), 2)
  await page.getByRole('article', { name: '第5场 · 阿同' }).waitFor()
  const identityAction = async (name, action = '加入身份操作') => {
    await button(name + '的更多操作').click()
    await page.getByRole('menuitem', { name: action }).click()
    await page.getByRole('menu').waitFor({ state: 'hidden' })
  }
  const selectPair = async (separate = false) => {
    await selectObjectGroup(page, '青衣', separate ? 2 : undefined)
    await identityAction('第2场 · 青衣')
    if (!await button('第5场 · 阿同的更多操作').isVisible()) {
      await selectObjectGroup(page, '青衣', 5)
    }
    await identityAction('第5场 · 阿同')
  }
  await identityAction('第2场 · 青衣')
  const topRow = page.getByRole('article').first()
  const y = (await topRow.boundingBox()).y
  await selectObjectGroup(page, '小双')
  await identityAction('第2场 · 小双')
  assert.equal(await button('身份操作').count(), 1)
  assert.equal((await topRow.boundingBox()).y, y)
  await button('身份操作').click()
  assert.ok(await page.getByRole('menuitem', { name: '关联为同一身份' }).isDisabled())
  await button('身份操作').click()
  await identityAction('第2场 · 小双', '退出身份操作')
  await selectObjectGroup(page, '信封')
  await identityAction('第5场 · 信封')
  assert.equal(await button('身份操作').count(), 0)
  await identityAction('第5场 · 信封', '退出身份操作')
  await selectObjectGroup(page, '青衣')
  await identityAction('第2场 · 青衣', '退出身份操作')
  await selectPair()
  await page.getByRole('button', { name: '身份操作' }).click()
  await page.getByRole('menuitem', { name: '各自新建身份' }).click()
  assert.deepEqual((await read()).contexts, changed)
  await button('保存修改').click()
  await button('保存修改').waitFor({ state: 'hidden' })
  const separated = (await read()).contexts
  assert.deepEqual(separated.s1.objects[0], { ...changed.s1.objects[0], story_id: null })
  assert.deepEqual(separated.s4, changed.s4)
  await button('返回').click()
  await cross.and(page.locator(':focus')).waitFor()
  await open.waitFor()
  await page.getByText('已选 0/5').waitFor()
  await cross.click()
  await selectPair(true)
  await page.getByRole('button', { name: '身份操作' }).click()
  await page.getByRole('menuitem', { name: '关联为同一身份' }).click()
  await button('保存修改').click()
  await groups.getByRole('button', { name: /青衣.*2 场.*已确认身份/ }).click()
  await button('批量配置参考').click()
  await page.getByRole('menuitem', { name: '选用项目参考' }).click()
  const batch = page.getByRole('dialog', { name: '批量配置参考' })
  await batch.getByLabel('项目参考').click()
  await page.getByText('已有角色', { exact: true }).last().click()
  await batch.getByText('全部场次', { exact: true }).click()
  await button('应用到 1 场').click()
  await button('保存修改').click()
  await button('保存修改').waitFor({ state: 'hidden' })
  const together = (await read()).contexts
  assert.equal(together.s4.objects[0].story_id, first.id)
  assert.equal(together.s1.objects[0].image_file_id, 'object-browser-image')
  assert.equal(together.s1.objects[0].description, first.description)
  await button('返回').click()
  await open.click()
  await page.getByLabel('青衣的故事身份').click()
  await page.getByText('独立身份', { exact: true }).last().click()
  await button('保存修改').click()
  await open.waitFor()
  const detached = (await read()).contexts
  assert.deepEqual(detached.s4, together.s4)
  const own = detached.s1.objects[0]
  assert.notEqual(own.story_id || own.id, first.id)
  assert.equal(own.image_file_id, 'object-browser-image')
  await open.click()
  await chooseIdentity('青衣')
  await button('保存修改').click()
  await open.waitFor()
  assert.equal((await read()).contexts.s1.objects[0].story_id, null)
  console.log('Storyboard identity passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
