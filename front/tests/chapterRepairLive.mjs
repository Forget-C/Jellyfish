import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function repair({ api, page, origin, read, snapshot, before }) {
  await page.goto(origin + '/projects/project?tab=chapters&edit=chapter')
  const editor = page.getByRole('dialog', { name: /^编辑章节/ })
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = editor.getByRole('textbox', { name: '章节原文', exact: true })
  const result = id => read(api + '/api/v1/film/tasks/' + id + '/result')
  const capture = path => page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST')
  const check = capture('/text/consistency-check/tasks')
  await button('原文一致性检查').click()
  const checkId = (await (await check).json()).data.task_id
  await button('检查结果').click()
  await report.getByRole('combobox', { name: '问题1性质' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
  const original = await result(checkId)
  assert.equal(original.result.issues.length, 2)
  const path = '/api/v1/text/optimization/tasks'
  for (const rejected of [true, false]) {
    const post = capture(path)
    await button('生成修复建议').click()
    const response = await post
    assert.equal(response.status(), 201, await response.text())
    const body = response.request().postDataJSON()
    assert.equal(body.check_task_id, checkId)
    const id = (await response.json()).data.task_id
    await button('返回报告').waitFor()
    const receipt = await result(id)
    console.log(checkId, id, receipt.result)
    assert.equal(await raw.inputValue(), before[0].raw_text)
    if (rejected) {
      assert.deepEqual(receipt.result, { applicable: false, rejection_reason: 'outside_selection' })
      assert.equal(await button('应用修复稿').count(), 0)
      const comparison = await page.request.get(api + path + '/' + id + '/rejection', {
        params: { project_id: 'project', chapter_id: 'chapter' }, headers: { 'request-id': body.request_id },
      })
      const { data } = await comparison.json()
      assert.deepEqual(data.selected_ranges, [{ start: 7, end: 10 }])
      assert.equal(data.rejected_text, '  🌙灯灭。\n灯灭。 ')
      const [selected] = body.consistency.issues
      const moved = { ...selected, evidence: original.result.issues[1].evidence }
      for (const [change, status] of [
        [{ script_text: '换稿' }, 409], [{ check_task_id: id }, 409],
        [{ chapter_id: null, draft_id: 'other', project_id: 'project' }, 409],
        [{ consistency: { ...body.consistency, issues: [moved] } }, 409],
        [{ consistency: { ...body.consistency, issues: [] } }, 422],
      ]) {
        const invalid = await page.request.post(api + path, { data: { ...body, ...change, request_id: randomUUID() } })
        assert.equal(invalid.status(), status, await invalid.text())
        console.log(status, await invalid.text())
      }
      await button('返回报告').click()
    } else {
      assert.equal(receipt.result.optimized_script_text, '  🌙灯亮。\n灯灭。 ')
      await button('应用修复稿').click()
      await report.waitFor({ state: 'hidden' })
      assert.equal(await raw.inputValue(), '  🌙灯亮。\n灯灭。 ')
    }
    assert.deepEqual(await result(checkId), original)
    assert.deepEqual(await snapshot(), before)
  }
  await button('保存').click()
  const confirm = button('确认保存章节')
  const success = page.getByText('章节已保存')
  await confirm.or(success).first().waitFor()
  if (await confirm.isVisible()) await confirm.click()
  await success.waitFor()
  const [saved, history] = await snapshot()
  assert.equal(saved.raw_text, '  🌙灯亮。\n灯灭。 ')
  assert.equal(history.length, before[1].length + 1)
  await page.reload()
  await raw.waitFor()
  assert.equal(await raw.inputValue(), saved.raw_text)
  assert.deepEqual(await result(checkId), original)
}
