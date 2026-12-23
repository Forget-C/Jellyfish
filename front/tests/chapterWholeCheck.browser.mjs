import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const issues = [
  ['language', 'contradiction', '她在见。', '错字'],
  ['language', 'contradiction', '他把书。', '缺少谓语'],
  ['fact', 'contradiction', '门同时开着又关着。', '状态冲突'],
  ['character_confusion', 'ambiguity', '两位哥哥走来，哥笑了。', '哪位哥哥'],
  ['semantics', 'optional', '远处传来声音。', '可补充声源'],
].map(([issue_type, classification, excerpt, description]) =>
  ({ target: 'source', issue_type, classification, excerpt, description, suggestion: '核对原意' }))
const source = '🌙阿姐下车，她说：“俺不去，不去……”\n' + issues.map(i => i.excerpt).join('\n')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'whole-check-', port: 16125, apiPort: 17125,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues },
  }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const check = async chapterId => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/consistency-check/tasks') && r.request().method() === 'POST')
    await button('原文一致性检查').click()
    const response = await receipt
    assert.equal(response.request().postDataJSON().script_text, source)
    assert.equal(response.request().postDataJSON().chapter_id ?? undefined, chapterId)
    return (await response.json()).data.task_id
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('雨夜')
  await raw.fill('别章内容')
  const creation = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await creation).json()).data
  await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
  assert.equal((await send(studio + '/chapters/' + chapter.id)).raw_text, '别章内容')
  assert.equal((await send(controls)).source_calls?.length ?? 0, 0)
  for (const editing of [false, true]) {
    await page.goto(url)
    await button(editing ? /雨夜 · 编辑章节/ : /新建章节/).click()
    if (!editing) await page.getByRole('radio', { name: '已有章节内容' }).check()
    await raw.fill('  ')
    assert.ok(await button('原文一致性检查').isDisabled())
    await page.getByText('请先输入原文', { exact: true }).waitFor({ timeout: 2000 })
    await raw.fill(source)
    await raw.selectText()
    await button('选段添加解释').click()
    await page.getByRole('textbox', { name: '解释1内容' }).fill('结尾有意留白')
    await button('确认此解释').click()
    const chapterId = editing ? chapter.id : undefined
    const task = id => send(api + '/api/v1/film/tasks/' + id + '/result')
    if (editing) {
      for (const cancelled of [true, false]) {
        await send(controls, { pause_worker: cancelled, fail_next: !cancelled })
        const attempt = await check(chapterId)
        if (cancelled) await button('取消检查').click()
        await page.locator('textarea[aria-label=章节原文]:enabled').waitFor({ timeout: 15000 })
        assert.equal((await task(attempt)).status, cancelled ? 'cancelled' : 'failed')
        assert.equal(await raw.inputValue(), source)
        await button(/已确认.*结尾有意留白/).waitFor()
      }
      await send(controls, { fail_next: false })
    }
    const id = await check(chapterId)
    await button('检查结果').waitFor({ timeout: 15000 })
    const receipt = await task(id)
    assert.equal(receipt.task_id, id)
    assert.equal(receipt.operation_key, 'script_consistency')
    assert.equal(receipt.metadata.chapter_id ?? undefined, chapterId)
    if (!editing) assert.ok(receipt.metadata.draft_id)
    assert.equal(receipt.status, 'succeeded')
    const { result } = receipt
    assert.equal(result.check_scope, 'source_consistency')
    assert.equal(result.source_version, createHash('sha256').update(source).digest('hex'))
    assert.deepEqual(result.issues.map(i => i.excerpt), issues.map(i => i.excerpt))
    const prompt = (await send(controls)).source_calls.at(-1)
    assert.ok(prompt.includes(source) && !prompt.includes('别章内容'))
    const notes = JSON.parse(prompt.split('## 补充解释（含待复核条目）\n')[1].split('\n')[0])
    assert.deepEqual(notes.adopted.map(item => item.text), ['结尾有意留白'])
    for (const [index, issue] of issues.entries()) {
      await button('检查结果').click()
      const row = report.getByRole('listitem').nth(index)
      await row.getByText(['明确问题', '明确问题', '明确矛盾', '待确认歧义', '可选补充'][index]).waitFor({ timeout: 2500 })
      await row.getByRole('button', { name: '定位原文' }).click()
      await report.waitFor({ state: 'hidden' })
      assert.equal(await raw.evaluate(f => f.value.slice(f.selectionStart, f.selectionEnd)), issue.excerpt)
    }
    assert.equal((await send(studio + '/chapters/' + chapter.id)).raw_text, '别章内容')
  }
} finally {
  await cleanup()
}
