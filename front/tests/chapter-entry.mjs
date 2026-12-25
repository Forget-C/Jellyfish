import assert from 'node:assert/strict'

// 从候选稿局部取用、已有内容新建或正式章节编辑进入故事理解。
export async function enterUnderstanding({ page, url, index, title, raw, candidate }) {
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: index ? '已有章节内容' : '从创意开始' }).check()
  await field('章节名称').fill(title)
  if (!index) {
    await field('最初创意').fill('两人相遇')
    await field('章节原文').fill('开头')
    await button('生成候选稿').click()
    assert.equal(await field('候选稿').inputValue(), candidate)
    await button('核对候选稿').click()
    await button('局部取用').click()
    for (const [name, action, end] of [['候选选段', '选用此段', raw.length], ['正文位置', '指定位置', 2]]) {
      await field(name).evaluate((node, n) => { node.focus(); node.setSelectionRange(0, n) }, end)
      await button(action).click()
    }
    await button('预览局部取用').click()
    await button('应用选段').click()
  } else await field('章节原文').fill(raw)
  const open = async () => {
    await page.goto(url)
    await button(new RegExp(title + ' · 编辑章节')).click()
  }
  let id
  if (index === 2) {
    id = await createChapter(page, false)
    await open()
  }
  assert.equal(await field('章节原文').inputValue(), raw)
  await button('故事理解').click()
  return { id, open }
}

export async function createChapter(page, idea) {
  const button = name => page.getByRole('button', { name, exact: true })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  if (idea) await button('确认创建').click()
  return (await (await created).json()).data.id
}

export async function analyzeChapter(page, { id, api, send }, name) {
  const button = name => page.getByRole('button', { name, exact: true })
  if (!await button(name).isVisible()) await button('分析设置').click()
  const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
  await button(name).click()
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const task = (await response.json()).data.task_id
  await button('取消分析').waitFor({ state: 'hidden' })
  const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
  assert.equal(result.status, 'succeeded', JSON.stringify(result))
  return result.result
}
