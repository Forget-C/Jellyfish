import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reading-', port: 4971, apiPort: 8971, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const send = async (url, data, method = 'POST') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const id = crypto.randomUUID()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=reading&draft=' + id
  const draft = studio + '/chapters/reading/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const text = '😀窗外\r\n雨。😀窗外\n雨。门开。'
  const scenes = [
    { id: 'a', title: '窗前', span: { start: 0, end: 7 } },
    { id: 'b', title: '窗后', span: { start: 7, end: 13 } },
    { id: 'c', title: '门边', span: { start: 13, end: 16 } },
  ]
  await send(studio + '/chapters', { id: 'reading', project_id: 'canvas-project', index: 0, title: '阅读', raw_text: text })
  const initial = await send(draft + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(draft + '/context' + query, { revision: initial.revision, scene_id: 'a', note: '保留窗框',
    shooting_notes: [
      { id: 'all', text: '暖色调', excluded: ['a'] },
      { id: 'a1', text: '雨声明显', scope: { start: 1, end: 3 } },
      { id: 'a2', text: '注意反光', scope: { start: 1, end: 3 } },
      { id: 'a3', text: '窗外逆光', scope: { start: 0, end: 6 } },
      { id: 'ab', text: '动作连续', scope: { start: 2, end: 10 } },
      { id: 'b1', text: '转为全景', scope: { start: 8, end: 10 } },
    ] }, 'PUT')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(url)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('原文与解释').click()
  const source = page.getByRole('region', { name: '原文正文' })
  const notes = page.getByRole('region', { name: '解释列表' })
  assert.equal(await source.textContent(), '😀窗外\r\n雨。')
  assert.equal(await button('管理解释').count(), 0)
  await notes.getByText('保留窗框').waitFor()
  await notes.getByText('本场已排除').waitFor()
  assert.ok(!(await notes.getByText('转为全景').count()))
  await source.getByText('外', { exact: true }).click()
  for (const value of ['雨声明显', '注意反光', '窗外逆光', '动作连续']) await notes.getByText(value).waitFor()
  assert.ok(!(await notes.getByText('暖色调').count()))
  await button('清除定位').click()
  await notes.getByText('适用 2 场 · 窗前、窗后', { exact: true }).waitFor()
  await button('定位原文 · 动作连续').click()
  assert.equal(await source.textContent(), text)
  const highlighted = source.getByRole('button', { name: '定位关联解释', pressed: true })
  assert.equal((await highlighted.allTextContents()).join(''), '外\r\n雨。😀窗外')
  await button('清除定位').click()
  await button('全部解释').click()
  await button('定位原文 · 转为全景').click()
  assert.equal(await highlighted.first().evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el.parentElement)
    range.setEndBefore(el)
    return range.toString()
  }), '😀窗外\r\n雨。😀')
  await source.evaluate(el => {
    const selection = window.getSelection()
    selection.selectAllChildren(el)
    document.execCommand('copy')
  })
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text)
  await button('清除定位').click()
  const read = async () => send(draft + query, undefined, 'GET')
  const original = await read()
  const edit = value => notes.getByRole('article').filter({ hasText: value }).getByRole('button', { name: '编辑解释' })
  const content = page.getByLabel('解释内容', { exact: true })
  const saveNote = button('保存共享解释')
  await edit('雨声明显').click()
  await content.fill('放弃本次')
  await button('取消编辑').click()
  assert.deepEqual((await read()).shooting_notes, original.shooting_notes)
  await edit('雨声明显').click()
  await content.fill('加重雨声')
  assert.ok(await edit('注意反光').isDisabled())
  await button('本场排除').click()
  await page.context().setOffline(true)
  await saveNote.click()
  await notes.getByRole('alert').waitFor()
  assert.equal(await content.inputValue(), '加重雨声')
  await page.context().setOffline(false)
  await saveNote.click()
  await edit('加重雨声').waitFor()
  const changed = await read()
  assert.deepEqual(changed.shooting_notes[2], original.shooting_notes[2])
  assert.deepEqual(changed.shooting_notes[1].excluded, ['a'])
  assert.deepEqual(changed.contexts, original.contexts)
  await edit('加重雨声').click()
  await button('恢复本场').click()
  await saveNote.click()
  await edit('加重雨声').waitFor()
  assert.deepEqual((await read()).shooting_notes[1].excluded, [])
  await button('添加全章解释').click()
  await content.fill('保持低机位')
  await saveNote.click()
  await edit('保持低机位').click()
  await button('忽略').click()
  await saveNote.click()
  await edit('保持低机位').waitFor()
  assert.equal((await read()).shooting_notes.at(-1).choice, 'skip')
  await edit('保持低机位').click()
  await button('移除解释').click()
  await saveNote.click()
  await saveNote.waitFor({ state: 'hidden' })
  assert.equal((await read()).shooting_notes.length, original.shooting_notes.length)
  await button('查看场次 · 窗后').click()
  await button('本场原文').click()
  await source.scrollIntoViewIfNeeded()
  const segment = await source.getByText('窗外', { exact: true }).boundingBox()
  await page.mouse.move(segment.x + 1, segment.y + segment.height / 2)
  await page.mouse.down()
  await page.mouse.move(segment.x + segment.width - 1, segment.y + segment.height / 2, { steps: 8 })
  await page.mouse.up()
  await button('复制选区').click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '窗外')
  await button('添加解释').click()
  await content.and(page.locator(':focus')).waitFor()
  await content.fill('重叠解释')
  await saveNote.click()
  await edit('重叠解释').click()
  assert.deepEqual((await read()).shooting_notes.at(-1).scope, { start: 8, end: 10 })
  await button('全章原文').click()
  await button('调整范围').click()
  const passage = page.getByLabel('解释范围原文')
  await passage.press('Home')
  await passage.press('Shift+ArrowRight')
  await button('取消选段').click()
  await button('定位原文 · 重叠解释').waitFor()
  await button('调整范围').click()
  await passage.press('Control+Home')
  for (let i = 0; i < 7; i++) await passage.press('Shift+ArrowRight')
  await button('确定选段').click()
  assert.equal(await button('定位原文 · 重叠解释').textContent(), '😀窗外\r\n雨。😀')
  await saveNote.click()
  await saveNote.waitFor({ state: 'hidden' })
  await page.reload()
  await button('原文与解释').click()
  await button('定位原文 · 重叠解释').click()
  assert.deepEqual((await read()).shooting_notes.at(-1).scope, { start: 0, end: 8 })
  assert.equal((await highlighted.allTextContents()).join(''), '😀窗外\r\n雨。😀')
  await button('查看场次 · 门边').click()
  assert.equal(await source.textContent(), text)
  await button('返回对象').click()
  await button('核对身份与参考').waitFor()
} finally { await cleanup() }
