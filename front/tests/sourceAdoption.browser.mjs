import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '灯已坏却发光。\n\n别走。\n别走。'
const repaired = source.replace('却', '不再')
const issue = { excerpt: '灯已坏却发光。', issue_type: 'fact', classification: 'contradiction', description: '灯已损坏', suggestion: '熄灯' }
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'source-adoption-', port: 4916, apiPort: 8916,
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
  const raw = page.getByLabel('章节原文', { exact: true })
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
  const apply = async () => {
    await button('应用修复稿').click()
    await report.waitFor({ state: 'hidden' })
    assert.equal(await raw.inputValue(), repaired)
  }
  await send(studio + '/chapters', { id: 'adopt', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source })
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))).toString('hex')
  await send(endpoint, { source_explanations: [{
    id: 'light', policy_version: 2, kind: 'explanation', source_version,
    excerpt: '灯', start: 0, end: 1, text: '指路灯',
  }] }, 'PATCH')
  assert.equal((await send(endpoint)).source_explanations[0].source_version, source_version)
  const posts = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/api/v1/')) posts.push(new URL(request.url()).pathname)
  })
  await page.goto(edit)
  await preview()
  await report.getByRole('button', { name: '关闭', exact: true }).last().click()
  await report.waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), source)
  await button('检查结果').click()
  await button('放弃建议').click()
  await button('生成修复建议').waitFor()
  assert.equal(await button('查看修复预览').count(), 0)
  assert.equal(await raw.inputValue(), source)
  await button('生成修复建议').click()
  await button('应用修复稿').waitFor()
  assert.equal((await send(endpoint)).raw_text, source)
  await apply()
  assert.equal((await send(endpoint)).raw_text, source)
  await page.keyboard.press('Escape')
  await raw.waitFor({ state: 'hidden' })
  await page.goto(edit)
  assert.equal(await raw.inputValue(), repaired)
  assert.equal((await send(endpoint)).raw_text, source)
  await raw.press('Meta+ArrowDown')
  await raw.pressSequentially('!')
  const final = repaired + '!'
  assert.equal(await raw.inputValue(), final)
  const save = button('保存')
  let writes = 0
  let release
  const delayed = new Promise(resolve => { release = resolve })
  await page.route('**/chapters/adopt', async route => {
    if (route.request().method() !== 'PATCH') return route.continue()
    if (++writes === 1) {
      const response = await route.fetch({ postData: { ...route.request().postDataJSON(), request_id: {} } })
      assert.equal(response.status(), 422)
      return route.fulfill({ response })
    }
    const response = await route.fetch()
    assert.ok(response.ok())
    await delayed
    await route.abort()
  })
  await save.click()
  await page.locator('.chapter-editor-feedback [role=alert]').first().waitFor()
  assert.equal(await raw.inputValue(), final)
  assert.equal((await send(endpoint)).raw_text, source)
  await button('核实保存结果').click()
  await page.getByText('未查到保存回执，请重新保存。', { exact: true }).waitFor()
  assert.equal(writes, 1)
  assert.equal(await raw.inputValue(), final)
  await save.click()
  await save.press('Enter')
  release()
  await page.getByText('保存结果未知', { exact: true }).waitFor({ timeout: 5000 })
  await page.route('**/adopt/receipts/*', route => route.abort(), { times: 1 })
  await button('核实保存结果').click()
  await page.getByText('保存结果未知', { exact: true }).waitFor()
  assert.equal(await raw.inputValue(), final)
  await button('核实保存结果').click()
  await page.getByText(/上次提交已保存/).waitFor()
  assert.equal(writes, 2)
  const chapter = await send(endpoint)
  assert.equal(chapter.raw_text, final)
  assert.deepEqual(chapter.source_explanations.map(n => [n.text, n.source_version]), [['指路灯', '']])
  await page.goto(edit)
  assert.equal(await raw.inputValue(), final)
  assert.equal((await send(controls)).source_calls.length, 3)
  const check = '/api/v1/text/consistency-check/tasks'
  const repair = '/api/v1/text/optimization/tasks'
  assert.deepEqual(posts, [check, repair, repair])

  await page.goto(list)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('新章')
  await raw.fill(source)
  await preview()
  await apply()
  assert.deepEqual(posts, [check, repair, repair, check, repair])
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const { data } = await (await created).json()
  assert.equal((await send(studio + '/chapters/' + data.id)).raw_text, repaired)
  assert.equal((await send(controls)).source_calls.length, 5)
} finally {
  await cleanup()
}
