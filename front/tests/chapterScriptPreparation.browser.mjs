import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'
import { singleEnv, raw } from './chapter-single-fixture.mjs'

const rain = '雨停了。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-script-preparation-', port: 16703, apiPort: 17703, env: { ...singleEnv,
    CANVAS_BROWSER_REVISION: JSON.stringify({ text: rain, edited: { TRUNCATE_IDENTITY_ONCE: true, ANALYSIS: {
      identities: [], empty: [{ unit: 1, excerpt: rain, reason: '天气变化，无具体角色' }],
    } } }),
  },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '交接', raw })
  const requests = []
  page.on('request', r => {
    if (r.url().endsWith('/analysis/tasks')) requests.push(r.postDataJSON().scope)
  })
  const prepare = async () => {
    await button(/^剧\s*本$/).click()
    await button('生成剧本').click()
  }
  await prepare()
  const panel = page.getByRole('region', { name: '剧本生成准备' })
  await panel.getByText(raw, { exact: true }).waitFor({ timeout: 3000 })
  await panel.getByText(/预计费用/).waitFor()
  await button('取消补查').click()
  assert.deepEqual(requests, [])
  await button('生成剧本').click()
  for (const [label, scope] of [['授权补查全文身份', 'identity_reading'], ['授权补查指代', 'references']]) {
    if (scope === 'references') {
      await button('编辑原文').click()
      const source = page.getByRole('textbox', { name: '章节原文', exact: true })
      await source.focus()
      await source.evaluate(el => el.setSelectionRange(71, 78))
      await prepare()
      await panel.getByLabel('转换范围').selectOption('selection')
      await panel.getByText(/选段未授权查阅必要身份/).waitFor()
      assert.deepEqual(requests, ['identity_reading'])
      await panel.getByLabel('转换范围').selectOption('all')
    }
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
    await button(label).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    assert.equal(requests.at(-1), scope)
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    console.log(scope, task, result.result.budget.task.used.requests)
  }
  await panel.getByText(/已分析指代/).waitFor()
  await prepare()
  assert.equal(await panel.getByRole('button', { name: /授权补查/ }).count(), 0)
  assert.deepEqual(requests, ['identity_reading', 'references'])
  const second = await enterUnderstanding({ page, url, index: 2, title: '雨', raw: rain })
  const tools = enabled => send(api + '/api/v1/llm/models/canvas-runtime-text',
    { capability_profile: { tool_calling: enabled } }, 'PATCH')
  await tools(false)
  await second.open()
  await prepare()
  await panel.getByText(/工具调用和工具结果回传/).waitFor()
  assert.ok(await button('授权补查全文身份').isDisabled())
  await tools(true)
  await second.open()
  await prepare()
  await button('授权补查全文身份').click()
  await panel.getByText(/截断/).waitFor({ timeout: 12000 })
  assert.equal(await panel.getByText(/已核实没有适用身份/).count(), 0)
  await button('授权补查全文身份').click()
  await panel.getByText(/已核实没有适用身份/).waitFor()
  assert.equal(await panel.getByRole('button', { name: /授权补查/ }).count(), 0)
  assert.deepEqual(requests, ['identity_reading', 'references', 'identity_reading', 'identity_reading'])
  const background = '旧桥已断。村子在山里。'
  await send(studio + '/chapters', { id: 'setting', index: 3, project_id: 'canvas-project',
    title: '设定', raw_text: background, source_classifications: [[0, 5], [5, background.length]].map(([start, end]) => ({
      id: 'setting-' + start, category: '背景设定', start, end, excerpt: background.slice(start, end),
    })) })
  await page.goto(url)
  await button(/设定 · 编辑章节/).click()
  const source = page.getByRole('textbox', { name: '章节原文', exact: true })
  await source.focus()
  await source.evaluate(el => el.setSelectionRange(0, 5))
  await prepare()
  await panel.getByText(/仅有背景设定/).waitFor({ timeout: 3000 })
  await panel.getByLabel('转换范围').selectOption('selection')
  await panel.getByText('旧桥已断。', { exact: true }).waitFor()
  await button('返回原文核对').click()
  assert.deepEqual(await source.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, 5])
  assert.deepEqual(requests, ['identity_reading', 'references', 'identity_reading', 'identity_reading'])
} finally {
  await cleanup()
}
