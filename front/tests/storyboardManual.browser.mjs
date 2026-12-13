import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-manual-', port: 4815, apiPort: 8815,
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
  const parts = ['🌧门。门。', '乙组。阿玉。', '甲组。']
  const text = parts.join('')
  const chapters = studio + '/chapters'
  await request(chapters, 'POST', { id: 'manual', project_id: 'canvas-project', index: 0, title: '手动对象', raw_text: text })
  const id = crypto.randomUUID()
  const path = chapters + '/manual/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const read = () => request(path + query)
  let end = 0
  const scenes = parts.map((part, i) => ({ id: 's' + i, title: '第' + (i + 1) + '场', selected: true,
    span: { start: end, end: end += Array.from(part).length } }))
  await request(path + query, 'PUT', { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') })
  const page = await device()
  page.setDefaultNavigationTimeout(30000)
  page.on('request', req => { editor = req.headers()['x-storyboard-window'] || editor })
  const button = name => page.getByRole('button', { name, exact: true })
  const add = button('添加对象')
  const confirm = button('添加并采用')
  const detail = page.getByRole('region', { name: '对象详情' })
  const name = detail.getByLabel('本场名称')
  const description = detail.getByLabel('本场描述')
  const select = async (start, count) => {
    const input = detail.getByLabel('本场原文')
    await input.press('Home')
    for (let i = 0; i < start; i++) await input.press('ArrowRight')
    for (let i = 0; i < count; i++) await input.press('Shift+ArrowRight')
    await button('确定选段').click()
  }
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=manual&draft=' + id + '&step=configure')
  await add.click()
  const local = detail.getByRole('toolbar', { name: '对象详情' })
  assert.equal(await local.getByRole('button', { name: '添加并采用' }).count(), 1)
  await name.fill('取消本次')
  assert.equal(await local.getByRole('button', { name: '取消编辑' }).count(), 0)
  const top = (await local.boundingBox()).y
  await button('确定选段').scrollIntoViewIfNeeded()
  assert.equal((await local.boundingBox()).y, top)
  await button('返回对象列表').click()
  await button('放弃修改').click()
  await add.and(page.locator(':focus')).waitFor()
  assert.deepEqual((await read()).contexts, {})
  await add.click()
  await name.fill('未保存')
  await button('返回对象列表').click()
  await button('放弃修改').click()
  assert.deepEqual((await read()).contexts, {})
  await add.click()
  await detail.getByLabel('对象类型').click()
  await page.getByText('道具', { exact: true }).last().click()
  await name.fill('侧门')
  await description.fill('木门挂着锁')
  await select(3, 2)
  await confirm.click()
  await page.getByRole('group', { name: '场次 1', exact: true }).getByText('已采用', { exact: true }).waitFor()
  await button('查看侧门详情').and(page.locator(':focus')).waitFor()
  await button('查看侧门详情').click()
  await button('定位原文').click()
  const source = detail.getByLabel('对象依据原文')
  await page.waitForFunction(node => node.selectionStart === 4 && node.selectionEnd === 6, await source.elementHandle())
  const draft = await read()
  assert.deepEqual(draft.object_task_ids, {})
  const [door] = draft.contexts.s0.objects
  assert.equal(door.kind, 'prop')
  assert.equal(door.manual_scene_id, 's0')
  assert.equal(door.excerpt, '门。')
  assert.deepEqual(door.span, { start: 3, end: 5 })
  assert.equal(door.asset_id, null)
  await button('返回对象列表').click()
  await add.click()
  await detail.getByRole('button', { name: '选用资源' }).click()
  const search = page.getByLabel('搜索项目资源')
  await search.fill('已有角色')
  await search.press('Enter')
  await button('选择已有角色').click()
  assert.equal(await name.inputValue(), '')
  await button('确认选用').click()
  await search.waitFor({ state: 'hidden' })
  assert.equal(await name.inputValue(), '已有角色')
  await name.fill('门卫')
  await description.fill('穿蓝衣')
  await select(1, 2)
  await confirm.click()
  await button('查看门卫详情').waitFor()
  const first = (await read()).contexts.s0
  const actor = first.objects[1]
  assert.equal(actor.image_file_id, 'object-browser-image')
  const cross = await request(path + '/cross-scene-objects' + query)
  assert.ok(cross.items.every(row => row.adopted && row.task_id === null))
  await button('查看场次 · 第2场').click()
  await add.click()
  await detail.getByLabel('故事身份', { exact: true }).click()
  await page.getByText('第1场 · 门卫', { exact: true }).last().click()
  await name.fill('阿玉')
  await description.fill('换了帽子')
  await select(3, 2)
  await confirm.click()
  await button('查看阿玉详情').and(page.locator(':focus')).waitFor()
  await button('查看阿玉详情').click()
  await button('查看场次 · 第1场').click()
  await button('查看门卫详情').waitFor()
  assert.equal(await detail.count(), 0)
  await button('查看场次 · 第2场').click()
  await button('查看阿玉详情').waitFor()
  const before = await read()
  assert.deepEqual(before.object_task_ids, {})
  const [yu] = before.contexts.s1.objects
  assert.equal(yu.story_id, actor.id)
  assert.equal(yu.asset_id, null)
  assert.equal(yu.manual_scene_id, 's1')
  assert.equal(yu.excerpt, '阿玉')
  await add.click()
  await name.fill('另一位门卫')
  await detail.getByLabel('另一位门卫的故事身份').click()
  await page.getByText('第1场 · 门卫', { exact: true }).last().click()
  await select(0, 2)
  await button('定位阿玉').waitFor()
  assert.ok(await confirm.isDisabled())
  await button('返回对象列表').click()
  await button('放弃修改').click()
  await page.reload()
  await button('查看阿玉详情').click()
  await detail.getByText('手动添加', { exact: true }).waitFor()
  assert.equal(await description.inputValue(), '换了帽子')
  await button('返回对象列表').click()
  const batch = async targets => {
    const revision = (await read()).revision
    await request(path + '/object-batch' + query, 'POST', { revision, targets, request_id: crypto.randomUUID() })
    for (let i = 0; i < 80; i++) {
      const data = await read()
      if (Object.keys(targets).every(key => data.object_task_ids[key] !== targets[key] &&
        data.object_task_statuses[key] === 'succeeded')) return data
      await delay(150)
    }
    assert.fail('等待提取超时')
  }
  const extracted = await batch({ s1: null, s2: null })
  const refreshed = await batch({ s1: extracted.object_task_ids.s1 })
  assert.deepEqual(refreshed.contexts.s1.objects, [yu])
  assert.deepEqual(refreshed.contexts.s0, first)
  await page.reload()
  await button('查看场次 · 第3场').click()
  await page.getByText('未识别到对象，可直接生成分镜').waitFor()
  await add.click()
  await detail.getByLabel('对象类型').click()
  await page.getByText('场所', { exact: true }).last().click()
  await name.fill('休息室')
  await select(0, 2)
  await confirm.click()
  await button('查看休息室详情').waitFor()
  const final = await read()
  assert.equal(final.contexts.s2.objects[0].kind, 'scene')
  assert.deepEqual(final.object_task_ids, refreshed.object_task_ids)
  const invalid = object_span => request(path + '/context' + query, 'PUT', {
    revision: final.revision, scope: 'object', scene_id: 's2', object_action: 'add', object_id: 'new',
    object_kind: 'scene', object_name: '越界', object_span, choices: { new: null },
  })
  await assert.rejects(invalid({ start: 0, end: 4 }), /422/)
  await assert.rejects(invalid({ start: 1, end: 1 }), /422/)
  assert.deepEqual((await read()).contexts, final.contexts)
  await request(path + '/generate' + query, 'POST', { revision: final.revision, scene_id: 's2' })
  for (let i = 0; i < 100; i++) {
    if ((await read()).runs.some(run => run.scene_id === 's2' && run.status === 'succeeded')) break
    await delay(150)
  }
  const generated = await read()
  assert.equal(generated.runs[0].status, 'succeeded')
  await page.reload()
  await add.click()
  await name.fill('补充人物')
  await select(0, 2)
  await confirm.click()
  const impact = page.getByRole('dialog', { name: '核对改稿影响' })
  await impact.getByText('直接影响 · 第3场').waitFor()
  await impact.getByRole('button', { name: /取.*消/ }).click()
  await impact.waitFor({ state: 'hidden' })
  assert.deepEqual((await read()).contexts, final.contexts)
  assert.equal((await read()).runs[0].task_id, generated.runs[0].task_id)
  await confirm.click()
  await button('确认改稿').click()
  await button('查看补充人物详情').waitFor()
  assert.deepEqual((await read()).contexts.s0, first)
  console.log('Manual objects passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
