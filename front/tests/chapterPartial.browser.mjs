import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const candidate = '重复。\n替换。\n\n新增。\n未选。\n重复。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-partial-', port: 16120, apiPort: 17120,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    idea: { candidate },
  }) },
})
console.log(output)
try {
  const page = await device({ permissions: ['clipboard-read', 'clipboard-write'] })
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/studio/chapters') && request.method() === 'POST') writes.push(request.url())
  })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const idea = '林渡推开门，看见了十年前已经去世的父亲。'
  const body = '重复。\n\n重复。'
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
  const first = await generate('生成候选稿')
  await field('候选稿').waitFor({ timeout: 15000 })
  assert.equal(await field('候选稿').inputValue(), candidate)
  assert.equal(await field('章节原文').inputValue(), body)
  assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), [
    { idea, draft: body, suggestion: '保留悬念' },
  ])
  assert.equal((await result(first)).result.candidate, candidate)
  const raw = field('章节原文')
  const current = body + '尾声。'
  await raw.fill(current)
  const edited = candidate.replace('替换', '替换🌙')
  const select = async (name, start, end) => {
    await field(name).evaluate((node, [a,b]) => {
      node.focus()
      node.setSelectionRange(a,b)
    }, [start,end])
  }
  const preview = button('预览局部取用')
  const choose = async target => {
    await button('局部取用').click({ timeout: 3000 })
    assert.ok(await preview.isDisabled())
    await select('候选选段', edited.indexOf('替换'), edited.indexOf('未选'))
    await button('选用此段').click()
    assert.ok(await preview.isDisabled())
    await select('正文位置', target, target + 3)
    await button('指定位置').click()
    await preview.click()
  }
  await button('核对候选稿').click()
  await field('编辑候选稿').fill(edited)
  await choose(0)
  assert.equal(await field('替换后正文').inputValue(), '替换🌙。\n\n新增。\n\n\n重复。尾声。')
  await button('返回修改').click()
  await select('正文位置', current.length, current.length)
  assert.ok(await preview.isDisabled())
  await button('指定位置').click()
  await preview.click()
  assert.equal(await field('替换后正文').inputValue(), current + '替换🌙。\n\n新增。\n')
  await button('返回修改').click()
  await button('返回整篇比较').click()
  await field('编辑候选稿').fill(edited + '变更')
  await button('关闭核对').click()
  assert.equal(await raw.inputValue(), current)
  await raw.fill(current + '新结尾。')
  await button('核对候选稿').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await choose(current.lastIndexOf('重复'))
  const final = '重复。\n\n替换🌙。\n\n新增。\n尾声。新结尾。'
  assert.equal(await field('替换后正文').inputValue(), final)
  assert.equal(await raw.inputValue(), current + '新结尾。')
  assert.ok(await page.getByRole('dialog', { name: '核对候选稿' }).evaluate(node => node.scrollWidth <= node.clientWidth))
  await button('应用选段').click()
  await page.setViewportSize({ width: 1280, height: 850 })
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
    for (const withheld of [candidate, idea, '保留悬念']) assert.ok(!json.includes(withheld))
  }
  await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /夜归 · 编辑章节/ }).click()
  assert.equal(await field('章节原文').inputValue(), final)
  assert.equal(await button('生成候选稿').count(), 0)
  assert.deepEqual((await send(read + '/history')).map(item => item.raw_text), [final])
  assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), [
    { idea, draft: body, suggestion: '保留悬念' },
  ])
} finally {
  await cleanup()
}
