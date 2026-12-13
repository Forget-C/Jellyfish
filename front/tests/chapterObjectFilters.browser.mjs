import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-object-filters-', port: 4924, apiPort: 8924, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const id = crypto.randomUUID()
  const path = studio + '/chapters/filters/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const request = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const text = '戊组。' + Array.from({ length: 20 }, (_, i) => (i < 5 ? '人物' : '道具') + i + '。').join('')
  await request(studio + '/chapters', { id: 'filters', project_id: 'canvas-project', index: 0, title: '筛选', raw_text: text })
  await request(path + query, { revision: 0, stage: 'configure', scenes: [
    { id: 'all', title: '合影', span: { start: 0, end: text.length } },
  ], source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=filters&draft=' + id)
  const section = page.getByRole('region', { name: '对象参考', exact: true })
  const button = name => section.getByRole('button', { name, exact: true })
  await button('提取对象').click()
  await section.getByText('待采用 20', { exact: true }).waitFor()
  const all = section.getByRole('checkbox', { name: '全选可采用对象' })
  const adopt = button('确认采用')
  const filter = async (n, kind) => {
    await button('筛选（' + n + '）').click()
    await page.getByLabel('全部类型').click()
    await page.getByText(kind, { exact: true }).last().click()
    await button('筛选（1）').click()
  }
  const saved = async action => {
    const done = page.waitForResponse(res => res.url().includes('/candidate-edits?'))
    await action()
    assert.ok((await done).ok())
  }
  await saved(() => all.uncheck())
  assert.ok(await adopt.isDisabled())
  await filter(0, '人物')
  assert.equal(await section.getByRole('article').count(), 5)
  await saved(() => all.check())
  for (const n of [3, 4]) await saved(() => section.getByLabel('选择人物' + n).uncheck())
  await filter(1, '道具')
  await saved(() => all.check())
  await section.getByText('已选 18 · 隐藏 3').waitFor()
  await button('下一页').click()
  await page.reload()
  await section.getByText('已选 18 · 隐藏 3').waitFor()
  await section.getByLabel('选择道具11').waitFor()
  const range = page.getByRole('navigation', { name: '场次范围' }).getByRole('checkbox', { name: '全选' })
  await range.click()
  await page.getByRole('button', { name: '已选 0/1' }).waitFor()
  const originCard = button('查看道具11详情')
  await originCard.focus()
  const before = (await originCard.boundingBox()).y
  await button('跨场对象').click()
  assert.equal(await page.getByRole('navigation', { name: '场次范围' }).count(), 0)
  const cross = page.getByRole('region', { name: '跨场对象', exact: true })
  assert.equal(await cross.count(), 1)
  const submit = cross.getByRole('button', { name: '确认采用（18）' })
  await submit.waitFor()
  const top = (await submit.boundingBox()).y
  assert.equal(await cross.getByRole('article').count(), 20)
  await cross.getByRole('article').last().scrollIntoViewIfNeeded()
  assert.equal((await submit.boundingBox()).y, top)
  for (const [label, value] of [['全部类型', '道具'], ['所属场次', '合影'], ['处理状态', '待采用']]) {
    await cross.getByLabel(label, { exact: true }).click()
    await page.getByText(value, { exact: true }).last().click()
  }
  assert.equal(await cross.getByRole('article').count(), 15)
  await cross.getByRole('button', { name: '筛选外 3' }).click()
  assert.equal(await cross.getByRole('article').count(), 20)
  await cross.getByRole('button', { name: '本场对象', exact: true }).click()
  await originCard.and(page.locator(':focus')).waitFor()
  assert.ok(Math.abs((await originCard.boundingBox()).y - before) < 3)
  await button('筛选（1）').waitFor()
  await range.click()
  await saved(() => all.uncheck())
  await section.getByText('已选 3 · 隐藏 3').waitFor()
  await adopt.click()
  await section.getByRole('tab', { name: '已采用 3' }).waitFor()
  await section.getByLabel('选择道具11').waitFor()
  assert.deepEqual((await request(path + query)).contexts.all.objects.map(item => item.name), ['人物0', '人物1', '人物2'])
  await originCard.focus()
  await button('跨场对象').click()
  const globalButton = name => page.getByRole('button', { name, exact: true })
  assert.ok(await globalButton('确认采用（0）').isDisabled())
  await saved(() => page.getByLabel('选择合影 · 道具11').check())
  await globalButton('确认采用（1）').click()
  await globalButton('确认采用').click()
  await page.getByText('已采用 4 · 待核对 16').waitFor()
  await globalButton('本场对象').click()
  await button('查看道具12详情').and(page.locator(':focus')).waitFor()
  await section.getByRole('tab', { name: '待采用 16', selected: true }).waitFor()
  await globalButton('已选 1/1').waitFor()
  await saved(() => all.check())
  await adopt.click()
  await section.getByRole('tab', { name: '待采用 2' }).waitFor()
  await button('清除筛选').click()
  await saved(() => all.check())
  await adopt.click()
  await section.getByText('已采用 20', { exact: true }).waitFor()
  assert.equal(await section.getByRole('tab').count(), 0)
  await filter(0, '道具')
  await button('添加对象').click()
  const detail = page.getByRole('region', { name: '对象详情' })
  await detail.getByLabel('本场名称').fill('新人物')
  await detail.getByRole('button', { name: '添加并采用' }).click()
  await button('查看新人物详情').and(page.locator(':focus')).waitFor()
  await section.getByText('已采用 21', { exact: true }).waitFor()
  await button('筛选（0）').waitFor()
} finally { await cleanup() }
