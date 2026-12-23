import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-analysis-', port: 16133, apiPort: 17133,
  env: { CANVAS_BROWSER_ANALYSIS_GATE: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来，他坐下。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
    { excerpt: '？', category: '待定事项', question: '是否为标记？' },
  ] }) },
})
try {
  const page = await device()
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('停稿')
  await raw.fill('林渡走来，他坐下。？')
  const submitted = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await button('分析原文').click()
  const response = await submitted
  const task = (await response.json()).data.task_id
  const { draft_id: id, project_id } = response.request().postDataJSON()
  const deadline = Date.now() + 12000
  while (!(await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls?.some(
    prompt => prompt.includes('林渡走来'))) {
    assert.ok(Date.now() < deadline, '提供方未收到原文')
    await page.waitForTimeout(100)
  }
  await raw.fill('停稿前继续写。')
  await button('返回').click()
  await page.reload()
  await button(/新建章节/).click()
  await button('续写 · 停稿').click()
  await button('取消分析').waitFor()
  assert.equal(await raw.inputValue(), '停稿前继续写。')
  assert.ok(await button('创建并继续').isDisabled())
  const create = () => page.request.post(studio + '/chapters', { data: { id, project_id, index: 99, title: '停稿' } })
  assert.equal((await create()).status(), 409)
  if (process.argv.includes('--lost')) {
    let lost = 0
    let requested = false
    const pattern = '**/film/tasks/**'
    await page.route(pattern, async route => {
      if (!route.request().url().includes(task)) return route.continue()
      if (route.request().url().endsWith('/cancel')) {
        const response = await route.fetch()
        requested = (await response.json()).data.cancel_requested
      } else if (requested) lost++
      await route.abort()
    })
    await button('停止分析并创建').click()
    const until = Date.now() + 6000
    while (!requested && Date.now() < until) await page.waitForTimeout(50)
    assert.ok(requested)
    await page.reload()
    await button(/新建章节/).click()
    await button('续写 · 停稿').click()
    await button(/重\s*试/).waitFor()
    assert.ok(lost > 0)
    assert.equal((await create()).status(), 409)
    assert.ok(!await button('创建并继续').count() || await button('创建并继续').isDisabled())
    const failed = page.waitForEvent('requestfailed', request => request.url().endsWith(task + '/result'))
    await button(/重\s*试/).click()
    await failed
    await button(/重\s*试/).waitFor()
    assert.equal((await create()).status(), 409)
    assert.ok(!await button('创建并继续').count() || await button('创建并继续').isDisabled())
    await page.unroute(pattern)
    const read = page.waitForResponse(r => r.url().endsWith(task + '/result') && r.ok())
    await button(/重\s*试/).click()
    await read
    await raw.waitFor({ timeout: 4000 })
    assert.equal(await raw.inputValue(), '停稿前继续写。')
    assert.equal(await button(/重\s*试/).count(), 0)
    assert.ok(await button('创建并继续').isDisabled())
    console.log('lost', lost, 'editor restored on retry')
    await page.reload()
    await button(/新建章节/).click()
    await button('续写 · 停稿').click()
    assert.equal(await raw.inputValue(), '停稿前继续写。')
    assert.ok(await button('创建并继续').isDisabled())
    assert.equal((await create()).status(), 409)
    await writeFile(output + '/browser.ready', '')
  } else {
    const [cancel] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(task + '/cancel')),
      button('停止分析并创建').click({ timeout: 4000 }),
    ])
    assert.ok((await cancel.json()).data.cancel_requested)
    assert.equal((await create()).status(), 409)
  }
  const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/studio/chapters'))
  if (process.argv.includes('--lost')) await button('创建并继续').click()
  else await writeFile(output + '/browser.ready', '')
  assert.equal((await (await created).json()).data.id, id)
  const read = (await (await page.request.get(studio + '/chapters/' + id)).json()).data
  assert.equal(read.raw_text, '停稿前继续写。')
  assert.ok(!read.understanding?.analyzed)
  assert.equal((await (await page.request.get(api + '/api/v1/film/tasks/' + task + '/result')).json()).data.status, 'cancelled')
  console.log(output, task, id)
} finally {
  await cleanup()
}
