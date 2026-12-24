import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-analysis-', port: 19665, apiPort: 18665,
  env: { CANVAS_BROWSER_ANALYSIS_GATE: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来，他坐下。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
    { excerpt: '？', category: '待定事项', question: '是否为标记？' },
  ] }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const endpoint = studio + '/chapters/analysis'
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'analysis', index: 98, project_id: 'canvas-project', title: '夜景', raw_text: '林渡走来，他坐下。？',
  } })
  assert.ok(created.ok(), await created.text())
  const other = await page.request.post(studio + '/chapters', { data: {
    id: 'writing', index: 99, project_id: 'canvas-project', title: '改稿', raw_text: '林渡走来，他坐下。？',
  } })
  assert.ok(other.ok(), await other.text())
  const open = async (name = /夜景 · 编辑章节/) => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await page.getByRole('button', { name }).click()
  }
  await open(/新建章节/)
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  await title.fill('准备放弃')
  await raw.fill('林渡走来，他坐下。？')
  let cancellations = 0
  let requests = 0
  page.on('request', request => {
    if (request.url().endsWith('/analysis/tasks')) requests++
  })
  await page.route('**/film/tasks/*/cancel', async route => {
    cancellations++
    await route.fetch()
    await route.abort()
  })
  const submitted = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await button('分析原文').click()
  const task = (await (await submitted).json()).data.task_id
  const tasks = (await (await page.request.get(studio.replace('/studio', '/film/tasks'))).json()).data.items
  const originTask = tasks.find(item => item.task_id === task)
  assert.equal(originTask.source?.kind, 'chapter_draft')
  assert.equal(originTask.source.id, (await submitted).request().postDataJSON().draft_id)
  await button('取消分析').waitFor()
  // 等隔离 Worker 领取任务再取消，避免排队任务立即结束而跳过停止中的交互。
  const statusUrl = studio.replace('/studio', '/film/tasks/') + task + '/status'
  const deadline = Date.now() + 10000
  while ((await (await page.request.get(statusUrl)).json()).data.status !== 'running') {
    assert.ok(Date.now() < deadline, '分析任务未进入执行状态')
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  await button('取消分析').dblclick()
  await raw.fill('停止期间继续编辑')
  assert.ok(await button('创建并继续').isDisabled())
  await page.waitForFunction(() => document.querySelector('.chapter-editor-tasks button:disabled')?.textContent.includes('取消分析'))
  assert.equal(cancellations, 1)
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await raw.waitFor({ state: 'hidden' })
  const status = async () => (await (await page.request.get(studio.replace('/studio', '/film/tasks/') + task + '/result')).json()).data
  const stopped = await status()
  assert.ok(stopped.cancel_requested || stopped.status === 'cancelled', stopped.status)
  assert.equal(cancellations, 1)
  assert.equal(requests, 1)
  await page.unroute('**/film/tasks/*/cancel')
  await open(/新建章节/)
  await title.waitFor()
  assert.equal(await button('续写 · 准备放弃').count(), 0)
  await title.fill('实际放弃')
  await raw.fill('林渡走来，他坐下。？')
  await button('分析原文').click()
  await button('取消分析').waitFor()
  const cancelled = page.waitForResponse(r => r.url().endsWith('/cancel'))
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  assert.ok((await (await cancelled).json()).data.cancel_requested)
  await raw.waitFor({ state: 'hidden' })
  await open()
  await title.fill('标题改动，正文相同')
  await button('分析原文').click()
  await button('取消分析').waitFor()
  await button('版本历史').click()
  await button(/比较记录 #/).last().click()
  await button('放弃修改并恢复到草稿').click()
  await button('返回').click()
  await raw.waitFor({ state: 'hidden' })
  await open(/改稿 · 编辑章节/)
  await button('分析原文').click()
  await button('取消分析').waitFor()
  await raw.fill('放弃这次编辑，保留正式分析')
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await raw.waitFor({ state: 'hidden' })
  await open(/改稿 · 编辑章节/)
  await button('取消分析').waitFor()
  await raw.fill('人工改写')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  assert.ok(await button('保存').isDisabled())
  await open(/改稿 · 编辑章节/)
  await button('取消分析').waitFor()
  assert.equal(await raw.inputValue(), '人工改写')
  assert.ok(await button('保存').isDisabled())
  await raw.focus()
  const height = (await raw.boundingBox()).height
  await writeFile(output + '/browser.ready', '')
  await button('查看旧分析').waitFor()
  assert.equal((await status()).status, 'cancelled')
  assert.equal(await raw.evaluate(el => el === document.activeElement), true)
  assert.equal((await raw.boundingBox()).height, height)
  assert.equal(await raw.inputValue(), '人工改写')
  assert.ok(await button('保存').isEnabled())
  await open(/改稿 · 编辑章节/)
  await button('查看旧分析').click()
  await page.getByText('是否为标记？', { exact: true }).waitFor()
  await button('关闭旧分析').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const written = (await (await page.request.get(studio + '/chapters/writing')).json()).data
  assert.equal(written.raw_text, '人工改写')
  assert.deepEqual(written.source_classifications, [])
  assert.ok(!written.understanding?.analyzed)
  await open()
  await button('查看旧分析').waitFor({ timeout: 5000 })
  assert.equal(await page.getByText('待核对 1', { exact: true }).count(), 0)
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await raw.waitFor({ state: 'hidden' })
  await open()
  await button('分析原文').click()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await button('他【林渡】').click()
  await page.getByText('动作延续', { exact: true }).waitFor()
  await button('返回注解').click()
  await page.getByRole('dialog').filter({ has: button('他【林渡】') }).locator('.ant-modal-close').click()
  await button('待核对').click()
  assert.equal(await page.getByRole('textbox', { name: '分类疑问' }).inputValue(), '是否为标记？')
  const history = async () => (await (await page.request.get(endpoint + '/history')).json()).data
  assert.equal((await history()).length, 1)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  assert.ok(await button('保存').isDisabled())
  assert.equal((await history()).length, 2)
  assert.equal(await button('更新分析').count(), 1)
  const beforePreview = requests
  await button('更新分析').click()
  await button('全章重新分析').waitFor()
  // 分类保留了疑问，应允许补查该处，整章重新分析仍可单独发起。
  await page.getByRole('checkbox', { name: /？/ }).waitFor()
  await button('暂不分析').click()
  assert.equal(requests, beforePreview)
  await button('更新分析').click()
  const renewed = page.waitForResponse(r => r.url().endsWith('/analysis/analysis/tasks'))
  await button('全章重新分析').click()
  const response = await renewed
  assert.equal(response.status(), 201)
  assert.equal(response.request().postDataJSON().scope, 'full')
  await page.getByText('理解尚未保存', { exact: true }).waitFor()
  assert.equal(requests, beforePreview + 1)
  await raw.fill('林渡走来，他坐下。？雨停。')
  await button('更新分析').click()
  await page.getByRole('checkbox', { name: /雨停。/ }).waitFor()
  await button('暂不分析').click()
  assert.equal(requests, beforePreview + 1)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await button('更新分析').click()
  await page.getByRole('checkbox', { name: /雨停。/ }).waitFor()
  await button('暂不分析').click()
  assert.equal(requests, beforePreview + 1)
  await open(/改稿 · 编辑章节/)
  await raw.fill('林渡走来，他坐下。？')
  // 模型能力异步加载，交由 Playwright 等待按钮可用后点击。
  await button('分析原文').click()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  assert.equal((await (await page.request.get(studio + '/chapters/writing')).json()).data.raw_text, '人工改写')
  await open(/改稿 · 编辑章节/)
  await page.getByText('待核对 1', { exact: true }).waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.ok((await (await page.request.get(studio + '/chapters/writing/history')).json()).data[0].understanding.analyzed)
  await open(/新建章节/)
  await title.waitFor()
  assert.equal(await button(/续写 · (实际放弃|准备放弃)/).count(), 0)
  await title.fill('继续修改的稿件')
  await raw.fill('林渡走来，他坐下。？')
  await button('分析原文').click()
  await button('取消分析').waitFor()
  await raw.fill('改为夜景')
  await open(/新建章节/)
  await title.fill('未创建的稿件')
  await raw.fill('林渡走来，他坐下。？')
  await button('分析原文').click()
  await button('取消分析').waitFor()
  assert.ok(await button('创建并继续').isDisabled())
  await open(/新建章节/)
  await button('续写 · 继续修改的稿件').click()
  await button('查看旧分析').waitFor()
  assert.equal(await raw.inputValue(), '改为夜景')
  await open(/新建章节/)
  await button('续写 · 未创建的稿件').click()
  await page.getByText('待核对 1', { exact: true }).waitFor()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await button('他【林渡】').waitFor()
  await page.getByRole('dialog').filter({ has: button('他【林渡】') }).locator('.ant-modal-close').click()
  const creation = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await creation).json()).data
  assert.ok(chapter.understanding.analyzed)
  assert.equal(chapter.source_classifications[1].question, '是否为标记？')
} finally {
  await cleanup()
}
