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
  await detail.getByRole('heading', { name: '本场原文 · 5 字' }).waitFor()
  assert.equal(await detail.getByRole('region', { name: '本场原文' }).textContent(), parts[0])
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
  await detail.getByRole('button', { name: '选用参考' }).click()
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
  await detail.getByLabel('移动到分组').click()
  await page.getByRole('button', { name: /门卫.*首见第 1 场/ }).click()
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
  await detail.getByLabel('移动到分组').click()
  assert.ok(await page.getByRole('button', { name: /门卫.*首见第 1 场/ }).isDisabled())
  await button('定位阿玉').waitFor()
  await page.keyboard.press('Escape')
  await select(0, 2)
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
  const lead = '林渡🌧。'
  const prefix = '林渡<清晨>🌧\r\n'.repeat(44)
  const quote = '🌧林渡 & 工程师\n'.repeat(40)
  const scene = prefix + quote + '林渡\n'.repeat(50)
  const raw = lead + scene
  const draftId = crypto.randomUUID()
  const long = chapters + '/reading/storyboard-drafts/' + draftId
  await request(chapters, 'POST', { id: 'reading', project_id: 'canvas-project', index: 1, title: '原文定位', raw_text: raw })
  const saved = await request(long + query, 'PUT', { revision: 0, stage: 'configure', scenes: [
    { id: 'lead', title: '开头', span: { start: 0, end: 4 } },
    { id: 'main', title: '工厂', span: { start: 4, end: Array.from(raw).length } },
  ], source_version: createHash('sha256').update(raw).digest('hex') })
  const lin = await request(long + '/context' + query, 'PUT', { revision: saved.revision, scope: 'object', scene_id: 'main',
    object_action: 'add', object_id: 'lin', object_kind: 'character', object_name: '林渡', choices: { lin: null },
    object_span: { start: Array.from(prefix).length, end: Array.from(prefix + quote).length } })
  await request(long + '/context' + query, 'PUT', { revision: lin.revision, scope: 'object', scene_id: 'main',
    object_action: 'add', object_id: 'engineer', object_kind: 'character', object_name: '工程师', choices: { engineer: null },
    object_span: { start: 0, end: 2 } })
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=reading&draft=' + draftId + '&step=configure&scene=main')
  await button('查看林渡详情').click()
  const reading = detail.getByRole('region', { name: '本场原文' })
  await reading.waitFor()
  const checkLayout = async () => {
    const frame = await detail.boundingBox()
    const header = await detail.getByRole('toolbar').boundingBox()
    const field = await description.boundingBox()
    const original = await reading.boundingBox()
    assert.equal(header.height, 56)
    assert.equal(header.x - frame.x, 16)
    assert.equal(original.x - frame.x, 16)
    assert.ok(field.height >= 144 && original.height >= 160)
    assert.ok(frame.y + frame.height >= 1030)
    assert.ok(Math.abs(frame.y + frame.height - original.y - original.height - 16) < 1)
    assert.ok(original.height > frame.height * 0.26 && original.height < frame.height * 0.46)
    return frame.height
  }
  await checkLayout()
  assert.equal(await reading.textContent(), scene)
  const mark = reading.getByRole('mark')
  assert.equal(await mark.count(), 1)
  assert.equal(await mark.textContent(), quote)
  const offset = () => mark.evaluate(node => {
    const region = node.closest('[role=region]')
    return (node.getBoundingClientRect().top - region.getBoundingClientRect().top) / region.clientHeight
  })
  assert.ok(Math.abs(await offset() - 1 / 3) < 0.04)
  await description.focus()
  assert.equal(await mark.textContent(), quote)
  await reading.evaluate(node => { node.scrollTop = 0 })
  await button('定位依据').click()
  assert.ok(Math.abs(await offset() - 1 / 3) < 0.04)
  await reading.selectText()
  assert.equal(await page.evaluate(() => getSelection().getRangeAt(0).toString()), scene)
  await button('返回对象列表').click()
  await button('全场对象管理').click()
  const group = text => page.getByRole('navigation', { name: '对象分组' }).locator('button[aria-current]')
    .filter({ has: page.getByText(text, { exact: true }) })
  await group('林渡').click()
  await detail.getByRole('heading', { name: /林渡/ }).waitFor()
  assert.ok(Math.abs(await offset() - 1 / 3) < 0.04)
  const height = await checkLayout()
  await description.fill('长描述'.repeat(600))
  assert.equal(await checkLayout(), height)
  await description.fill('')
  const readingTop = () => reading.evaluate(node => node.scrollTop)
  await reading.evaluate(node => { node.scrollTop = 480 })
  await description.fill('工位前')
  assert.equal(await readingTop(), 480)
  await description.fill('')
  await group('工程师').click()
  await detail.getByRole('heading', { name: /工程师/ }).waitFor()
  assert.equal(await readingTop(), 0)
  await reading.evaluate(node => { node.scrollTop = 260 })
  await group('林渡').click()
  assert.equal(await readingTop(), 480)
  await button('定位依据').click()
  assert.ok(Math.abs(await offset() - 1 / 3) < 0.04)
  await group('工程师').click()
  assert.equal(await readingTop(), 260)
  await button('返回').click()
  await button('全场对象管理').click()
  await group('工程师').click()
  assert.equal(await readingTop(), 0)
  console.log('Manual objects passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
