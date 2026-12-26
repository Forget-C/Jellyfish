import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'

const { origin, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-manual-script-', port: 16704, apiPort: 17704, env: {},
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const open = async target => {
    await target.goto(url)
    await target.getByRole('button', { name: /雨夜 · 编辑章节/ }).click()
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await field('章节名称').fill('雨夜')
  const id = await createChapter(page, false)
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url())
  })
  await open(page)
  assert.equal(await button('编辑原文').getAttribute('aria-pressed'), 'true')
  await button('故事理解').click()
  await open(page)
  assert.equal(await button('故事理解').getAttribute('aria-pressed'), 'true')
  await button('剧本').click()
  await button('生成剧本').waitFor()
  await button('手动编写').click()
  await page.getByText(/逐场维护参与者、动作、对白/).waitFor()
  await button('前往原文').waitFor()
  await button('继续手写').click()
  await page.getByText(/不会回写原文/).waitFor()
  await button('插入空场').click()
  await field('场头').fill('车站 · 夜')
  await page.reload()
  assert.equal(await field('场头').inputValue(), '车站 · 夜')
  await button('添加动作').click()
  await field('动作').fill('林渡合上伞。')
  await open(page)
  assert.equal(await field('动作').inputValue(), '林渡合上伞。')
  assert.equal(await button('继续手写').count(), 0)
  assert.deepEqual(writes, [])
  assert.equal((await send(studio + '/chapters/' + id + '/history')).length, 1)
  assert.equal(await button('保存').isEnabled(), true)
  await button('保存').click()
  await page.getByText(/请先正式保存章节原文或故事设定/).waitFor()
  await page.close()
  const other = await device()
  await open(other)
  await other.getByRole('button', { name: '剧本', exact: true }).click()
  await other.getByRole('button', { name: '手动编写' }).waitFor()
  assert.equal(await other.getByRole('textbox', { name: '场头' }).count(), 0)
  const updates = []
  other.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') updates.push(request.url())
  })
  const otherButton = name => other.getByRole('button', { name, exact: true })
  await otherButton('生成剧本').click()
  await other.getByRole('textbox', { name: '章节原文' }).fill('雨落在站台。')
  await otherButton('剧本').click()
  await otherButton('手动编写').click()
  await otherButton('从原文生成').click()
  assert.equal(await otherButton('故事理解').getAttribute('aria-pressed'), 'true')
  const setting = '人物设定：林渡，车站值班员。'
  await otherButton('编辑原文').click()
  await other.getByRole('textbox', { name: '章节原文' }).fill(setting)
  await otherButton('保存').click()
  await other.getByText('章节已保存').waitFor()
  await otherButton('剧本').click()
  await otherButton('手动编写').click()
  await otherButton('继续手写').click()
  await otherButton('保存').click()
  await other.getByText(/至少添加一场/).waitFor()
  await otherButton('插入空场').click()
  await other.getByRole('textbox', { name: '场头' }).fill('车站 · 夜')
  await otherButton('保存').click()
  await other.getByText(/请补齐或移除空场/).waitFor()
  await otherButton('添加动作').click()
  const action = other.getByRole('textbox', { name: '动作', exact: true })
  await action.fill('林渡合上伞。')
  await otherButton('保存').click()
  await other.getByText('当前正式剧本', { exact: true }).waitFor()
  await action.fill('林渡打开伞。')
  await otherButton('保存').click()
  await other.getByText('当前正式剧本', { exact: true }).waitFor()
  await action.fill(' ')
  await otherButton('保存').click()
  await other.getByText(/请补齐或移除空场/).waitFor()
  await other.reload()
  assert.equal(await action.inputValue(), ' ')
  const reader = await device()
  await open(reader)
  await reader.getByRole('button', { name: '剧本', exact: true }).click()
  assert.equal(await reader.getByRole('textbox', { name: '动作', exact: true }).inputValue(), '林渡打开伞。')
  await reader.getByText('人工创作', { exact: true }).waitFor()
  const adoptedBasis = reader.locator('details').filter({ has: reader.getByText('正式剧本采用的原文或设定', { exact: true }) })
  await adoptedBasis.getByText(setting, { exact: true }).waitFor()
  const path = studio + '/chapters/' + id
  const read = storyboardRequests(reader).send
  const current = await read(path)
  const [scene] = current.structured_script.scenes
  for (const invalid of [
    { scenes: [] }, { scenes: [scene, scene] }, { scenes: [{ ...scene, items: [] }] },
    { scenes: [{ ...scene, items: [{ ...scene.items[0], text: '   ' }] }] },
    { scenes: [scene], source_text: '替换正式设定' },
  ]) {
    const rejected = await reader.request.patch(path, { data: {
      expected_basis_version: current.basis_version, structured_script: invalid,
    } })
    assert.equal(rejected.status(), 422)
  }
  assert.deepEqual((await read(path)).structured_script, current.structured_script)
  const history = await read(path + '/history')
  // 原文保存前预览出处，后两次只改剧本，均不触发分析或再次预览。
  const chapterUrl = origin + '/api/v1/studio/chapters/' + id
  assert.deepEqual(updates, [chapterUrl + '/source-preview', chapterUrl, chapterUrl, chapterUrl])
  assert.equal(history.length, 4)
  assert.equal(history[0].raw_text, setting)
  assert.equal(history[0].structured_script.source_text, setting)
  assert.equal(history[1].structured_script.scenes[0].items[0].text, '林渡合上伞。')
  const edit = name => reader.getByRole('textbox', { name, exact: true })
  const click = name => reader.getByRole('button', { name, exact: true }).click()
  await edit('全章叙事说明').fill('回忆中的雨夜')
  await edit('全章明确要求').fill('不揭示来客身份')
  await click('保存')
  await reader.getByText('当前正式剧本', { exact: true }).waitFor()
  await reader.getByText('场头与本场要求', { exact: true }).click()
  const fields = {
    原稿场号: '12A', 标题: '候车', 地点: '车站、门外', 内外景: '内转外', 时段: '夜至晨',
    剧情时间: '前一天', 叙事形式: '闪回', 本场叙事说明: '独自候车', 本场明确要求: '收伞后再开伞',
  }
  for (const [label, value] of Object.entries(fields)) await edit(label).fill(value)
  await click('编辑原文')
  await click('剧本')
  await reader.reload()
  await reader.getByText('场头与本场要求', { exact: true }).click()
  for (const [label, value] of Object.entries(fields)) assert.equal(await edit(label).inputValue(), value)
  assert.equal(await edit('全章叙事说明').inputValue(), '回忆中的雨夜')
  assert.equal(await edit('全章明确要求').inputValue(), '不揭示来客身份')
  await click('保存')
  await reader.getByText('当前正式剧本', { exact: true }).waitFor()
  const saved = (await read(path)).structured_script
  assert.equal(saved.scenes[0].id, scene.id)
  assert.equal(saved.scenes[0].items[0].id, scene.items[0].id)
  const writes05 = []
  reader.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes05.push(request.url())
  })
  const detail = async (kind, values) => {
    await reader.getByText(kind + '详情', { exact: true }).last().click()
    for (const [label, value] of Object.entries(values)) await edit(label).last().fill(value)
  }
  await detail('动作', { 主体: '林渡', 涉及对象: '伞', 关键变化位置: '伞柄' })
  const append = async (kind, text, values) => {
    await click('添加' + kind)
    await edit(kind).last().fill(text)
    if (values) await detail(kind, values)
  }
  await append('动作', '他走到门边。')
  await append('对白', '谁？', { 说话人: '林渡', 说话对象: '来客', 表达方式: '低声', 原稿表演提示: '迟疑' })
  await append('对白', '请进。')
  await click('在第 3 项后插入')
  await reader.getByRole('menuitem', { name: '声音', exact: true }).click()
  await edit('声音').fill('敲门声')
  await detail('声音', { 声源: '门', 空间关系: '来自门外', 局部地点: '门外', 局部时间: '黎明' })
  await append('描述', '站台空无一人。', { 描述对象: '站台', 描述范围: '仅近处' })
  await append('画面文字', '  03:09  ', { 文字载体: '时刻表' })
  await append('转场', '淡出', { 关联位置: '时刻表后' })
  await append('叙事说明', '听见敲门', { 说明类别: '情境', 作用范围: '本段', 必要背景: '值班' })
  await click('插入空场')
  await reader.getByText('场头与本场要求', { exact: true }).last().click()
  await edit('原稿场号').last().fill('12A')
  await reader.getByRole('button', { name: '添加声音', exact: true }).last().click()
  await edit('声音').last().fill('铃响')
  await reader.reload()
  await click('阅读剧本')
  const lines = ['林渡打开伞。', '他走到门边。', '谁？', '敲门声', '请进。', '站台空无一人。', '  03:09  ', '淡出', '听见敲门', '铃响']
  assert.deepEqual(await reader.getByRole('article').locator('p').allTextContents(), lines)
  await click('编辑剧本')
  assert.equal(await edit('声音').first().inputValue(), '敲门声')
  await click('保存')
  await reader.getByText('当前正式剧本', { exact: true }).waitFor()
  assert.deepEqual(writes05, [origin + '/api/v1/studio/chapters/' + id])
  const result = (await read(path)).structured_script
  const [first, second] = result.scenes
  assert.notEqual(first.id, second.id)
  assert.equal(first.source_number, '12A')
  assert.equal(second.source_number, '12A')
  assert.equal(second.heading, '')
  assert.deepEqual(result.scenes.flatMap(row => row.items.map(item => item.text)), lines)
  assert.equal(first.items[0].id, scene.items[0].id)
  assert.deepEqual(first.items[3].attributes, { source: '门', space: '来自门外', location: '门外', time: '黎明' })
  assert.equal(first.items[2].attributes.performance, '迟疑')
  assert.equal(first.items[5].attributes.scope, '仅近处')
  assert.equal(first.items[6].attributes.carrier, '时刻表')
  assert.equal(first.items[7].attributes.position, '时刻表后')
  assert.equal(first.items[8].attributes.background, '值班')
  for (const invalid of [{ kind: 'other' }, { attributes: { carrier: '越界字段' } }]) {
    const rejected = await reader.request.patch(path, { data: {
      expected_basis_version: (await read(path)).basis_version,
      structured_script: { scenes: [{ ...first, items: [{ ...first.items[0], ...invalid }] }] },
    } })
    assert.equal(rejected.status(), 422)
  }
  assert.deepEqual((await read(path)).structured_script, result)
} finally {
  await cleanup()
}
