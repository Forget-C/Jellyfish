import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const candidate = '门后是空荡荡的走廊。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-adoption-', port: 16121, apiPort: 17121,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    idea: { candidate },
  }) },
})
console.log(output)
try {
  const page = await device({ hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] })
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/studio/chapters') && request.method() === 'POST') writes.push(request.url())
  })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const idea = '林渡推开门，看见了十年前已经去世的父亲。'
  const body = '夜里。\n'.repeat(90) + '林渡推开门。'
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  assert.equal(await button('生成候选稿').count(), 0)
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await field('章节名称').fill('夜归')
  await field('最初创意').fill(idea)
  await field('章节原文').fill(body)
  const advice = field('本次生成建议')
  await advice.fill('保留悬念', { timeout: 3000 })
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const generate = async (name = '再次生成') => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks') && r.request().method() === 'POST')
    await button(name).click()
    const response = await receipt
    const data = await response.json()
    console.log(response.status(), data)
    return data.data.task_id
  }
  await send(controls, { pause_worker: true })
  const first = await generate('生成候选稿')
  await advice.fill('改写结尾')
  const raw = field('章节原文')
  const current = body + '雨停了。'
  await raw.fill(current)
  await raw.evaluate(node => {
    node.setSelectionRange(160, 160)
    node.scrollTop = 600
  })
  const position = () => raw.evaluate(node => [node === document.activeElement, node.selectionStart,
    node.selectionEnd, node.scrollTop, Math.round(node.getBoundingClientRect().top)])
  const before = await position()
  assert.ok(before[0] && before[3] > 0)
  await send(controls, { pause_worker: false })
  await field('候选稿').waitFor({ timeout: 15000 })
  assert.equal(await field('候选稿').inputValue(), candidate)
  assert.equal(await raw.inputValue(), current)
  await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.deepEqual(await position(), before)
  await page.getByText('第 1 轮 · 正文已变化 · 建议已变化', { exact: true }).waitFor({ timeout: 2000 })
  assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), [
    { idea, draft: body, suggestion: '保留悬念' },
  ])
  assert.equal((await result(first)).result.candidate, candidate)
  await button('核对候选稿').click({ timeout: 3000 })
  const review = page.getByRole('dialog', { name: '核对候选稿' })
  assert.equal(await review.getByLabel('生成时建议').inputValue(), '保留悬念')
  assert.equal(await review.getByLabel('当前建议').inputValue(), '改写结尾')
  assert.equal(await review.getByLabel('生成时依据').inputValue(), body)
  assert.equal(await review.getByLabel('当前手改').inputValue(), current)
  assert.equal(await review.getByLabel('新结果').inputValue(), candidate)
  const edited = '门后只有一盏灯。\n雨停了。'
  await field('编辑候选稿').fill(edited)
  await button('预览整篇替换').click()
  assert.equal(await field('替换后正文').inputValue(), edited)
  await button('返回修改').click()
  await button('关闭核对').click()
  await review.waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), current)
  assert.equal(await field('候选稿').inputValue(), edited)
  await button('核对候选稿').click()
  await button('局部取用').click()
  for (const [name, action] of [['候选选段', '选用此段'], ['正文位置', '指定位置']]) {
    await field(name).focus()
    await page.keyboard.press('ControlOrMeta+a')
    await button(action).click()
  }
  await button('预览局部取用').click()
  assert.equal(await field('替换后正文').inputValue(), edited)
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), current)
  const revised = '新开头。' + current
  await raw.fill(revised)
  await button('核对候选稿').click()
  await button('局部取用').click()
  assert.equal(await field('正文位置').inputValue(), revised)
  assert.equal(await field('候选选段').inputValue(), edited)
  assert.ok(await button('预览局部取用').isDisabled())
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), revised)
  assert.equal(await advice.inputValue(), '改写结尾')
  const second = await generate()
  await field('候选稿').nth(1).waitFor({ timeout: 15000 })
  await page.getByText('第 2 轮', { exact: true }).waitFor()
  await button('不用此稿').first().click()
  await button('保留编辑').click()
  assert.equal(await field('候选稿').first().inputValue(), edited)
  await button('不用此稿').last().click()
  assert.equal(await field('候选稿').count(), 1)
  assert.equal((await result(second)).result.candidate, candidate)
  assert.equal(await advice.inputValue(), '改写结尾')
  for (const undo of [true, false]) {
    if (!undo) await page.setViewportSize({ width: 390, height: 844 })
    await button('核对候选稿').click()
    await button('预览整篇替换').click()
    assert.equal(await raw.inputValue(), revised)
    assert.ok(await review.evaluate(node => node.scrollWidth <= node.clientWidth))
    await button('整篇应用').click()
    await review.waitFor({ state: 'hidden' })
    assert.equal(await raw.inputValue(), edited)
    if (undo) await button('撤销整篇应用').click()
  }
  await button('故事理解').tap()
  await button('原文').tap()
  assert.equal(await raw.inputValue(), edited)
  await button('编辑原文').tap()
  await page.setViewportSize({ width: 1280, height: 850 })
  await raw.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+c')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), edited)
  const final = edited + '手写结尾。'
  await field('章节原文').fill(final)
  await button('故事理解').press('Enter')
  assert.equal(await raw.inputValue(), final)
  await button('编辑原文').press('Enter')
  assert.equal(await raw.inputValue(), final)
  const creation = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  assert.ok((await page.getByRole('dialog', { name: '确认创建' }).textContent()).includes(final))
  assert.deepEqual(writes, [])
  await button('确认创建').click()
  const response = await creation
  const chapter = (await response.json()).data
  const read = studio + '/chapters/' + chapter.id
  for (const value of [response.request().postDataJSON(), chapter, await send(read), await send(read + '/history')]) {
    const json = JSON.stringify(value)
    assert.ok(json.includes(JSON.stringify(final)))
    for (const withheld of [candidate, idea, '保留悬念', '改写结尾']) assert.ok(!json.includes(withheld))
  }
  await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /夜归 · 编辑章节/ }).click()
  assert.equal(await field('章节原文').inputValue(), final)
  assert.equal(await button('生成候选稿').count(), 0)
  assert.deepEqual((await send(read + '/history')).map(item => item.raw_text), [final])
  assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), [
    { idea, draft: body, suggestion: '保留悬念' },
    { idea, draft: revised, suggestion: '改写结尾' },
  ])
} finally {
  await cleanup()
}
