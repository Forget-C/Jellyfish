import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { browserCleanup, browserOutput } from './browser-runtime.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-task-results-')
const server = await createServer({ root, cacheDir: output + '/vite-cache', server: { host: '127.0.0.1', port: 4890, open: false } })
let browser
const cleanup = browserCleanup(() => ({ browser, server }))
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })

  const tasks = [
    ['portrait-old', 'script_character_portrait', '旧版人物分析'],
    ['portrait-new', 'script_character_portrait', '新版人物分析'],
    ['text', 'script_optimize', '正文修复'],
    ['media', 'video_generation', '媒体生成'],
  ].map(([task_id, task_kind, title]) => ({
    task_id, task_kind, title, status: 'succeeded', stage: 'succeeded', progress: 100,
    created_at_ts: 1789430400, updated_at_ts: 1789430400,
  }))
  const portrait = (hairLabel) => ({
    result: { suggestions: [{ field: 'hair', value: '短发', source: 'explicit', evidence: '小雨留着短发。', internal: '不允许展示的原始字段' }] },
    presentation: { sections: [{ kind: 'list', field: 'suggestions', label: '资产建议', fields: [
      { field: 'field', label: '字段', description: '建议所属的资产字段', value_labels: { hair: hairLabel } },
      { field: 'value', label: '建议值' },
      { field: 'source', label: '来源', value_labels: { explicit: '原文明示' } },
      { field: 'evidence', label: '原文依据' },
    ] }] },
  })
  const results = {
    'portrait-old': portrait('发型发色'),
    'portrait-new': portrait('新版发型'),
    text: { result: { optimized_script_text: '第一场\n修复后的正文' },
      presentation: { sections: [{ kind: 'text', field: 'optimized_script_text', label: '修复稿' }] } },
    media: { outputs: [
      { ordinal: 1, file_id: 'clip', media_type: 'video' },
      { ordinal: 0, file_id: 'still', media_type: 'image' },
    ], presentation: { sections: [{ kind: 'media', field: 'outputs', label: '生成文件' }] } },
  }
  await page.route('**/api/**', route => {
    const { pathname } = new URL(route.request().url())
    if (pathname.endsWith('/still/download')) {
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrYQAAAAASUVORK5CYII='
      return route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') })
    }
    if (pathname.endsWith('/clip/download')) return route.fulfill({ status: 404 })
    const taskId = pathname.match(/\/tasks\/([^/]+)\/result$/)?.[1]
    const data = taskId ? { ...tasks.find(task => task.task_id === taskId), ...results[taskId] }
      : pathname.endsWith('/film/tasks') ? { items: tasks, next_cursor: null }
      : pathname.endsWith('/projects') ? { items: [], pagination: { total: 0 } } : []
    return route.fulfill({ json: { success: true, data } })
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.getByRole('button', { name: '任务中心', exact: true }).click()
  await page.getByRole('dialog', { name: '任务中心', exact: true }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  async function openResult(title) {
    await history.getByRole('row').filter({ hasText: title }).getByRole('button', { name: '查看结果', exact: true }).click()
    await dialog.waitFor()
  }
  async function closeResult() {
    await dialog.getByRole('button', { name: /Close|关闭/ }).click()
    await dialog.waitFor({ state: 'hidden' })
  }

  await openResult('旧版人物分析')
  for (const text of ['发型发色', '短发', '原文明示', '小雨留着短发。']) {
    await dialog.getByText(text, { exact: true }).waitFor()
  }
  assert.equal(await dialog.getByText('不允许展示的原始字段').count(), 0)
  assert.equal(await dialog.locator('input, textarea, [contenteditable="true"]').count(), 0)
  await closeResult()
  await openResult('新版人物分析')
  await dialog.getByText('新版发型', { exact: true }).waitFor()
  assert.equal(await dialog.getByText('发型发色', { exact: true }).count(), 0)
  await closeResult()
  await openResult('正文修复')
  await dialog.getByText('修复后的正文', { exact: false }).waitFor()
  assert.equal(await dialog.locator('.ant-typography.whitespace-pre-wrap').textContent(), '第一场\n修复后的正文')
  await closeResult()
  await openResult('媒体生成')
  const media = dialog.locator('li img, li video')
  await media.last().waitFor()
  assert.deepEqual(await media.evaluateAll(items => items.map(item => item.tagName)), ['IMG', 'VIDEO'])
  console.log('Historical labels, selected fields, read-only text and ordered file previews verified.')
} finally {
  await cleanup()
}
