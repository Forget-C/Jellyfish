import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

export async function drafts({ page, origin, read, snapshot, before, submit }) {
  const url = origin + '/projects/project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const dialog = page.getByRole('dialog', { name: '精简结果', exact: true })
  async function start(source, action = '智能精简') {
    await raw.fill(source)
    const response = page.waitForResponse(r => r.url().endsWith(submit))
    await button(action).click()
    const accepted = await response
    const body = accepted.request().postDataJSON()
    assert.equal(body.script_text, source)
    const { data } = await accepted.json()
    console.log(body, data.task_id)
    return { body, result: () => read(origin + '/api/v1/film/tasks/' + data.task_id + '/result') }
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  const source = '雨停了。雨停了。'
  const created = await start(source)
  assert.equal(created.body.project_id, 'project')
  assert.ok(created.body.draft_id && !created.body.chapter_id)
  await button('精简结果').click()
  await dialog.getByText('删除重复。', { exact: true }).waitFor()
  assert.equal(await dialog.getByLabel('当前原文').inputValue(), source)
  assert.equal(await dialog.getByLabel('精简内容').inputValue(), '雨停。')
  assert.equal((await created.result()).result.simplified_script_text, '雨停。')
  await button('放弃精简结果').click()
  assert.equal(await raw.inputValue(), source)
  assert.deepEqual(await snapshot(), before)

  await page.goto(url + '&edit=chapter')
  for (const [input, action, code, reason] of [
    ['空白样本。', '智能精简', 'empty_simplification', /精简正文为空/],
    ['截断样本。', '再次发起', 'response_truncated', /模型输出被截断/],
  ]) {
    const failed = await start(input, action)
    await page.getByText(reason).first().waitFor()
    await button('再次发起').waitFor()
    const receipt = await failed.result()
    assert.equal(receipt.error_code, code)
    assert.ok(!receipt.result)
    assert.equal(await button('精简结果').count(), 0)
    assert.equal(await raw.inputValue(), input)
    assert.deepEqual(await snapshot(), before)
  }
  const draft = '灯灭了。灯灭了。'
  const saved = await start(draft, '再次发起')
  assert.equal(saved.body.chapter_id, 'chapter')
  await button('精简结果').click()
  await dialog.getByText('突出熄灯。').waitFor()
  assert.equal(await dialog.getByLabel('当前原文').inputValue(), draft)
  assert.equal(await dialog.getByLabel('精简内容').inputValue(), '灯灭。')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  const changed = '钟响。夜深了。'
  await raw.fill(changed)
  await page.reload()
  await button('精简结果').click()
  await dialog.getByText('突出熄灯。').waitFor()
  await dialog.getByRole('button', { name: '用精简稿替换原文' }).click()
  await button('确认替换').waitFor()
  assert.equal(await raw.inputValue(), changed)
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: '再次发起' }).click()
  const current = '钟响。天亮了。'
  let accepted
  try {
    const submission = page.waitForResponse(r => r.url().endsWith(submit))
    await page.getByRole('tooltip').getByRole('button', { name: '再次发起' }).click()
    accepted = await submission
    assert.equal(accepted.request().postDataJSON().script_text, changed)
    if (await dialog.isVisible()) await dialog.getByRole('button', { name: '关闭', exact: true }).last().press('Enter')
    await dialog.waitFor({ state: 'hidden' })
    await raw.fill(current)
  } finally {
    await writeFile(process.argv[4] + '/edited', '')
  }
  await button('对照精简任务').click()
  const taskId = (await accepted.json()).data.task_id
  const receipt = await read(origin + '/api/v1/film/tasks/' + taskId + '/result')
  assert.equal(receipt.result.simplification_summary, '省略钟声。')
  assert.equal(receipt.result.simplified_script_text, '夜深。')
  console.log(taskId)
  async function compare(tab) {
    const result = tab.getByRole('dialog', { name: '任务结果', exact: true })
    await result.getByText('#' + taskId, { exact: false }).first().waitFor()
    const usage = receipt.usage.stages.script_simplify
    assert.equal(usage.requests, 1)
    assert.ok(usage.estimated_input > 0 && usage.estimated_output > 0)
    await result.getByText(/请求 1 · 工具 0 · 修正 0/).first().waitFor()
    const tokens = await result.innerText()
    assert.ok(tokens.includes(`输入 0 + 按 UTF-8 字节数估算 ${usage.estimated_input}`))
    assert.ok(tokens.includes(`输出 0 + 按 UTF-8 字节数估算 ${usage.estimated_output}`))
    await result.getByText(/查看生成核对/).click()
    assert.equal(await result.getByLabel('生成时依据').inputValue(), changed)
    assert.equal(await result.getByLabel('当前手改').inputValue(), current)
    assert.equal(await result.getByLabel('新结果').inputValue(), '夜深。')
    assert.equal(await result.getByRole('button', { name: '用精简稿替换原文' }).count(), 0)
  }
  await compare(page)
  assert.equal(await raw.inputValue(), current)
  assert.deepEqual(await snapshot(), before)

  const other = await page.context().newPage()
  await other.goto(url + '&edit=chapter')
  const take = other.getByRole('button', { name: '接管编辑' })
  await take.click()
  await take.waitFor({ state: 'hidden' })
  await other.getByRole('button', { name: '对照精简任务' }).click()
  await compare(other)
  assert.deepEqual(await snapshot(), before)
}
