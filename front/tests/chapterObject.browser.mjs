import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-object-', port: 4710, apiPort: 8710, env: { CANVAS_TEST_CONTEXT: '1' },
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
  const entities = studio + '/entities/'
  await send(entities + 'actor', 'POST', { id: 'library-zhang', name: '小张' })
  await send(entities + 'actor/library-zhang/images', 'POST', { file_id: 'object-browser-image', is_primary: true })
  await send(entities + 'character', 'POST', { id: 'same-xia', project_id: project, name: '阿霞' })
  await send(entities + 'character', 'POST', { id: 'same-li', project_id: project, name: '老李' })
  await send(entities + 'character/same-li/images', 'POST', { file_id: 'costume-image', is_primary: true })
  const imports = []
  let windowId
  page.on('request', request => {
    windowId = request.headers()['x-storyboard-window'] || windowId
    if (request.method() === 'POST' && request.url().endsWith('/entities/character/image-source')) imports.push(request.postDataJSON().id)
  })
  await page.goto(url)
  await button('批量提取对象').click()
  await button('提取所选（1 场）').click()
  const card = name => page.getByRole('article', { name, exact: true })
  const liCard = card('老李 · 待采用')
  await liCard.waitFor()
  const typography = await liCard.getByText('甲组服装', { exact: true }).evaluate(node => {
    const { fontSize, lineHeight } = getComputedStyle(node)
    return [fontSize, lineHeight]
  })
  assert.deepEqual(typography, ['12px', '18px'])
  assert.equal(await liCard.getByRole('button', { name: '编辑' }).innerText(), '')
  const selection = liCard.getByRole('checkbox')
  const appearance = () => liCard.evaluate(node => {
    const { borderColor, backgroundColor } = getComputedStyle(node)
    return { borderColor, backgroundColor }
  })
  await page.mouse.move(0, 0)
  const normal = await appearance()
  await liCard.hover()
  assert.notEqual((await appearance()).borderColor, normal.borderColor)
  await selection.click()
  await page.mouse.move(0, 0)
  assert.notEqual((await appearance()).backgroundColor, normal.backgroundColor)
  await selection.click()
  await liCard.getByRole('button', { name: '选用', exact: true }).click()
  const choose = page.getByRole('dialog', { name: '选用项目资源' })
  await choose.getByRole('button', { name: '选择已有角色', exact: true }).click()
  await choose.getByRole('button', { name: '确认选用' }).click()
  await liCard.getByRole('img', { name: '老李的参考图' }).waitFor()
  assert.equal((await send(path + query)).contexts.group?.objects?.length ?? 0, 0)
  await page.reload()
  await liCard.getByRole('img', { name: '老李的参考图' }).waitFor()
  await liCard.getByRole('button', { name: '清除关联' }).click()
  await liCard.getByRole('img', { name: '人物', exact: true }).waitFor()
  const same = name => card(name + ' · 待采用').getByRole('button', { name: '选用同名' })
  await same('阿霞').click()
  const xia = card('阿霞 · 待采用')
  await xia.getByRole('button', { name: '准备图片' }).waitFor()
  await xia.getByRole('button', { name: '仅采用文字' }).click()
  await same('阿霞').waitFor()
  await same('老李').click()
  await liCard.getByRole('img', { name: '老李的参考图' }).waitFor()
  assert.equal(await page.getByRole('dialog', { name: '选用同名资源' }).count(), 0)
  await liCard.getByRole('button', { name: '清除关联' }).click()
  await same('老李').waitFor()
  const open = card('小张 · 待采用').getByRole('button', { name: '查看小张详情' })
  await open.press('Enter')
  const detail = page.getByRole('region', { name: '对象详情' })
  await detail.getByText('小张', { exact: true }).waitFor()
  assert.ok(await button('查看场次 · 片头').isVisible())
  assert.equal(await detail.getByText('老李', { exact: true }).count(), 0)
  await button('定位原文').click()
  const source = detail.getByRole('textbox', { name: '对象依据原文' })
  assert.equal(await source.inputValue(), text)
  assert.deepEqual(await source.evaluate(node => [node.selectionStart, node.selectionEnd]),
    [text.lastIndexOf('小张。'), text.lastIndexOf('小张。') + 3])
  await button('收起原文').click()
  await button('返回分镜配置').click()
  await open.and(page.locator(':focus')).waitFor()
  await open.click()
  await button('选用同名').click()
  const picker = page.getByRole('dialog', { name: '选用同名资源' })
  await picker.getByRole('button', { name: '选择小张', exact: true }).click()
  await picker.getByRole('button', { name: '导入并选用' }).click()
  await picker.waitFor({ state: 'hidden' })
  await detail.getByRole('img', { name: '小张已选参考图' }).waitFor()
  const read = () => send(path + query)
  assert.equal(imports.length, 1)
  assert.equal((await read()).contexts.group?.objects?.length ?? 0, 0)
  const images = entities + 'character/' + imports[0] + '/images'
  await send(images + '/' + (await send(images)).items[0].id, 'PATCH', { file_id: 'costume-image' })
  await button('确认采用').click()
  await detail.getByText('项目参考已变化，请核对最新图片后重试').waitFor()
  await button('确认采用').click()
  await detail.waitFor({ state: 'hidden' })
  assert.equal(imports.length, 1)
  const saved = await read()
  const [zhang] = saved.contexts.group.objects
  assert.equal(zhang.asset_id, imports[0])
  assert.equal(zhang.image_file_id, 'costume-image')
  assert.equal(saved.contexts.group.pending_object_ids.length, 2)
  await page.getByRole('tab', { name: '待采用 2', selected: true }).waitFor()
  await page.getByRole('tab', { name: '已采用 1' }).click()
  const adopted = card('小张 · 已采用')
  await adopted.waitFor()
  assert.equal(await adopted.getByRole('checkbox').count(), 0)
  const portrait = adopted.getByRole('img', { name: '小张已选参考图' })
  await portrait.evaluate(node => node.decode())
  await portrait.click()
  await page.getByRole('dialog', { name: '小张已选参考图' }).waitFor()
  assert.equal(await detail.count(), 0)
  await page.keyboard.press('Escape')
  await adopted.getByRole('button', { name: '编辑' }).click()
  await detail.getByLabel('小张的项目参考').click()
  await page.getByText('已有角色', { exact: true }).last().click()
  await button('返回分镜配置').click()
  await button('放弃修改').click()
  await detail.waitFor({ state: 'hidden' })
  assert.deepEqual((await read()).contexts.group, saved.contexts.group)
  await page.getByRole('tab', { name: '待采用 2' }).click()
  await card('老李 · 待采用').getByRole('button', { name: '编辑' }).click()
  await button('确认采用').click()
  await detail.waitFor({ state: 'hidden' })
  const before = await read()
  await page.getByRole('tab', { name: '已采用 2' }).click()
  await adopted.getByRole('button', { name: '编辑' }).click()
  await detail.getByLabel('小张的项目参考').click()
  await page.getByText('已有角色', { exact: true }).last().click()
  await button('保存对象参考').click()
  await detail.waitFor({ state: 'hidden' })
  await page.reload()
  await adopted.waitFor()
  const after = await read()
  const [changed, li] = after.contexts.group.objects
  assert.deepEqual(changed, { ...zhang, asset_id: 'object-browser-character', image_file_id: 'object-browser-image' })
  assert.deepEqual(li, before.contexts.group.objects[1])
  assert.deepEqual(after.contexts.group.pending_object_ids, before.contexts.group.pending_object_ids)
  await adopted.getByRole('button', { name: '编辑' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('移除关联').click()
  assert.ok(await detail.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth))
  await page.screenshot({ path: output + '/object-mobile.png' })
  await button('保存对象参考').click()
  await detail.waitFor({ state: 'hidden' })
  assert.deepEqual((await read()).contexts.group.objects, [{ ...zhang, asset_id: null, image_file_id: null }, li])
  await adopted.getByRole('button', { name: '选用同名' }).click()
  await picker.getByRole('button', { name: '选择小张', exact: true }).first().click()
  await picker.getByRole('button', { name: '确认选用' }).click()
  await portrait.waitFor()
  await send(images + '/' + (await send(images)).items[0].id, 'PATCH', { file_id: 'object-browser-image' })
  await page.reload()
  await adopted.getByRole('button', { name: '更新参考图' }).click()
  await portrait.waitFor()
  const repaired = (await read()).contexts.group
  assert.deepEqual(repaired.objects, [{ ...zhang, image_file_id: 'object-browser-image' }, li])
  assert.deepEqual(repaired.pending_object_ids, before.contexts.group.pending_object_ids)
  await adopted.getByRole('button', { name: '清除关联' }).click()
  await adopted.getByRole('button', { name: '选用同名' }).waitFor()
  assert.deepEqual((await read()).contexts.group.objects, [{ ...zhang, asset_id: null, image_file_id: null }, li])
  const invalid = await page.request.put(path + '/context' + query, { headers: { 'X-Storyboard-Window': windowId },
    data: { scope: 'object', object_action: 'refresh', revision: (await read()).revision, scene_id: 'group',
      object_id: zhang.id, choices: { [zhang.id]: null, [li.id]: null } } })
  assert.equal(invalid.status(), 422)
  console.log('Chapter object detail passed')
} catch (error) {
  console.error(await page.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
