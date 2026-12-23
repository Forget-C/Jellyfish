import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '灯已坏却发光。\n\n别走。\n别走。'
const repaired = source.replace('却', '不再')
const issue = { excerpt: '灯已坏却发光。', issue_type: 'fact', classification: 'contradiction', description: '灯已损坏', suggestion: '熄灯' }
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'restore-result-', port: 16147, apiPort: 17147,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues: [issue] }, repair: { optimized_script_text: repaired, change_summary: '熄灯' },
  }) },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const list = origin + '/projects/canvas-project?tab=chapters'
  const edit = list + '&edit=adopt'
  const endpoint = studio + '/chapters/adopt'
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const button = name => page.getByRole('button', { name, exact: true }).last()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const preview = async () => {
    await button('原文一致性检查').click()
    await button('检查结果').click()
    await report.getByRole('combobox', { name: '问题1性质' }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
    await button('生成修复建议').click()
    assert.equal(await report.getByLabel('修改后').textContent(), repaired)
  }
  const old = '雨已经停了。'
  const oldQuote = '门开了。'
  const obsolete = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(oldQuote))).toString('hex')
  await send(studio + '/chapters', { id: 'adopt', project_id: 'canvas-project', index: 0, title: '旧稿',
    raw_text: old, condensed_text: '雨停。', source_explanations: [{
      id: 'door', policy_version: 2, kind: 'explanation', source_version: obsolete,
      excerpt: oldQuote, start: 0, end: 4, text: '开门者是姐姐',
    }] })
  await send(endpoint, { title: '灯下', raw_text: source, condensed_text: '', source_explanations: [] }, 'PATCH')
  const formal = await send(endpoint)
  const history = await send(endpoint + '/history')
  const selected = history[1]
  assert.equal(selected.raw_text, old)
  await page.goto(list)
  await button(/灯下 · 编辑章节/).click()
  const request = page.waitForResponse(r => r.url().endsWith('/text/optimization/tasks') && r.request().method() === 'POST')
  await preview()
  const task = (await (await request).json()).data.task_id
  const taskUrl = api + '/api/v1/film/tasks/' + task + '/result'
  const result = await send(taskUrl)
  assert.equal(result.status, 'succeeded')
  assert.equal(result.result.optimized_script_text, repaired)
  assert.ok(await button('应用修复稿').isEnabled())
  await button('关闭').click()
  const writes = []
  page.on('request', r => {
    if (r.url().includes('/api/') && !['GET', 'OPTIONS'].includes(r.method()) && !r.url().endsWith('/identity-preview')) writes.push(r.url())
  })
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + selected.id + ' ·')).click()
  await button('整条恢复到草稿').click()
  await page.locator('.chapter-editor-history').waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), old)
  await raw.fill(old + '继续写。')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await page.reload()
  assert.equal(await raw.inputValue(), old + '继续写。')
  await button(/待定位.*开门者/).waitFor({ timeout: 4000 })
  await button('编辑解释 1').click()
  assert.ok(await button('确认此解释').isDisabled())
  await button('精简结果').click()
  assert.equal(await page.getByRole('textbox', { name: '精简内容' }).inputValue(), '雨停。')
  await button('关闭').click()
  await page.goto(edit + '&sourceTask=' + task)
  await raw.waitFor()
  await report.getByText(/检查规则已变化/).waitFor()
  await button('应用修复稿').waitFor()
  assert.ok(await button('应用修复稿').isDisabled())
  assert.equal(await raw.inputValue(), old + '继续写。')
  assert.deepEqual(await send(endpoint + '/history'), history)
  assert.deepEqual(await send(endpoint), formal)
  assert.equal((await send(taskUrl)).status, 'succeeded')
  assert.equal((await send(controls)).source_calls.length, 2)
  assert.deepEqual(writes, [])
  console.log('restored', task)
} finally {
  await cleanup()
}
