import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export async function consistency({ api, page, origin, read, snapshot, before }) {
  await page.goto(origin + '/projects/project?tab=chapters&edit=chapter')
  const editor = page.getByRole('dialog', { name: /^编辑章节/ })
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const button = name => editor.getByRole('button', { name, exact: true })
  const raw = editor.getByRole('textbox', { name: '章节原文', exact: true })
  const locate = report.getByRole('button', { name: '定位原文' })
  const original = before[0].raw_text
  const check = async (source, expected) => {
    if (source !== original) await raw.fill(source)
    const post = page.waitForResponse(r => r.url().endsWith('/text/consistency-check/tasks'))
    if (source === original) await button('原文一致性检查').click()
    else {
      await button('检查结果').click()
      await report.getByRole('button', { name: '重新检查' }).click()
      await page.getByRole('button', { name: '重新检查', exact: true }).last().click()
    }
    const response = await post
    assert.equal(response.request().postDataJSON().script_text, source)
    const id = (await response.json()).data.task_id
    const task = api + '/api/v1/film/tasks/' + id + '/result'
    let receipt
    for (let i = 0; i < 120; i++) {
      receipt = await read(task)
      if (['failed', 'succeeded'].includes(receipt.status)) break
      await delay(100)
    }
    console.log(id, receipt.status, receipt.error, receipt.usage?.stages)
    assert.equal(receipt.operation_key, 'script_consistency')
    assert.equal(receipt.metadata.chapter_id, 'chapter')
    const usage = receipt.usage.stages.script_consistency
    assert.equal(usage.requests, 1)
    if (expected === '供应商请求失败，HTTP 400') assert.equal(usage.unavailable, 1)
    else assert.deepEqual([usage.input_tokens, usage.output_tokens], [120, 30])
    if (expected) {
      assert.equal(receipt.status, 'failed')
      assert.ok(!receipt.result && receipt.error.includes(expected))
      await report.getByText(new RegExp(expected)).first().waitFor()
      await report.getByRole('button', { name: '关闭', exact: true }).last().click()
      await report.waitFor({ state: 'hidden' })
    } else {
      assert.equal(receipt.status, 'succeeded')
      assert.deepEqual(receipt.result.checked_lines, [1, 2])
      assert.equal(receipt.result.source_version, createHash('sha256').update(source).digest('hex'))
    }
    assert.deepEqual(await snapshot(), before)
    return { task, receipt }
  }
  const { task, receipt } = await check(original)
  const [anchor] = receipt.result.issues[0].evidence
  assert.deepEqual(anchor, { chunk_id: 'source', start_char: 7, end_char: 10, quote: '灯亮。' })
  await button('检查结果').click()
  await report.getByText('第二次亮灯前没有熄灯').waitFor()
  await locate.click()
  await report.waitFor({ state: 'hidden', timeout: 3000 })
  assert.deepEqual(await raw.evaluate(el => [el.selectionStart, el.selectionEnd]), [8, 11])
  assert.equal(await raw.inputValue(), original)
  await page.reload()
  await button('检查结果').waitFor()
  await raw.fill('换稿')
  await button('检查结果').click()
  await report.getByText(/已变化，请重新检查/).waitFor()
  assert.ok(await locate.isDisabled())
  await report.getByText('查看检查依据').click()
  assert.equal(await report.getByLabel('检查时原文').textContent(), original)
  await report.getByRole('button', { name: '关闭', exact: true }).last().click()
  for (const [source, error] of [['部分。\n未查。', '部分未查'], ['缺答。\n空。', '返回不完整'],
    ['截断。\n空。', '返回不完整'], ['无效。\n空。', '结果无效'], ['失败。\n空。', '供应商请求失败，HTTP 400']]) {
    await check(source, error)
  }
  const clean = await check('雨停。\n天晴。')
  assert.deepEqual(clean.receipt.result.issues, [])
  await report.getByText('已核清', { exact: true }).waitFor()
  await report.getByRole('button', { name: '关闭', exact: true }).last().click()
  await raw.fill('再次改文。')
  await button('检查结果').click()
  await report.getByText('未核清', { exact: true }).waitFor()
  assert.deepEqual(await read(task), receipt)
  assert.deepEqual(await snapshot(), before)
}
