// 仅由 tests.agent_validation.chapter_simplification 提供合成章节和临时后端。
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { repair } from './chapterRepairLive.mjs'
import { consistency } from './chapterConsistencyLive.mjs'
import { drafts } from './chapterSimplificationDrafts.mjs'
import react from '@vitejs/plugin-react'

const api = process.argv[2]
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const cacheDir = await mkdtemp('.vite-simplify-')
const server = await createServer({
  configFile: false, plugins: [react()], cacheDir,
  server: { host: '127.0.0.1', port: 0, proxy: { '/api': api } },
})
let browser
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch()
  const context = await browser.newContext()
  const page = await context.newPage()
  page.setDefaultTimeout(35000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const chapter = api + '/api/v1/studio/chapters/chapter'
  const read = async url => (await (await page.request.get(url, { failOnStatusCode: true })).json()).data
  const snapshot = async () => [await read(chapter), await read(chapter + '/history')]
  const before = await snapshot()
  const submit = '/api/v1/text/simplification/tasks'
  const journey = { drafts, consistency, saved, repair }[process.argv[3]]
  await journey({ api, page, origin, read, snapshot, before, submit })
} finally {
  await browser?.close()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}

async function saved({ page, read, snapshot, before, submit, origin }) {
  const attempts = []
  await page.route('**' + submit, async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length !== 1) return route.continue()
    const accepted = await route.fetch({ failOnStatusCode: true })
    attempts[0].receipt = (await accepted.json()).data
    await route.abort()
  })
  await page.goto(origin + '/projects/project?tab=chapters&edit=chapter')
  const editor = page.getByRole('dialog', { name: /^编辑章节/ })
  const button = name => editor.getByRole('button', { name, exact: true })
  const raw = editor.getByRole('textbox', { name: '章节原文', exact: true })
  await button('智能精简').click()
  await button('核实提交').waitFor()
  await page.reload()
  const replay = page.waitForResponse(response => response.url().endsWith(submit))
  await button('核实提交').click()
  const { receipt, ...original } = attempts[0]
  const { data } = await (await replay).json()
  assert.equal(data.task_id, receipt.task_id)
  assert.ok(data.reused)
  assert.equal(original.chapter_id, 'chapter')
  assert.equal(original.script_text, before[0].raw_text)
  assert.deepEqual(attempts[1], original)
  const dialog = page.getByRole('dialog', { name: '精简结果', exact: true })
  for (let i = 0; i < 2; ++i) {
    if (i) await page.reload()
    await dialog.or(button('精简结果')).first().waitFor()
    if (!await dialog.isVisible()) await button('精简结果').click()
    await dialog.getByText('压缩出场动作。', { exact: true }).waitFor()
    assert.equal(await dialog.getByLabel('精简内容', { exact: true }).inputValue(), '阿旧来，灯亮。')
    assert.equal(await raw.inputValue(), original.script_text)
    if (!i) {
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
  }
  const task = api + '/api/v1/film/tasks/' + data.task_id + '/result'
  const result = await read(task)
  const stage = result.usage.stages.script_simplify
  assert.equal(stage.requests, 1)
  assert.equal(stage.unavailable, 1)
  assert.ok(stage.estimated_input > 0 && stage.estimated_output > 0)
  assert.equal(result.result.simplified_script_text, '阿旧来，灯亮。')
  assert.equal(result.result.simplification_summary, '压缩出场动作。')
  for (const [change, status] of [[{ script_text: '异稿' }, 409], [{ chapter_id: null }, 409], [{ suggestion: '另写' }, 422]]) {
    const conflict = await page.request.post(api + submit, { data: { ...original, ...change } })
    assert.equal(conflict.status(), status)
  }
  assert.deepEqual(await read(task), result)
  assert.deepEqual(await snapshot(), before)
  await dialog.getByRole('button', { name: '用精简稿替换原文' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), '阿旧来，灯亮。')
  assert.deepEqual(await snapshot(), before)
  assert.equal(attempts.length, 2)
  await button('保存').click()
  const confirm = page.getByRole('button', { name: '确认保存章节', exact: true })
  const success = page.getByText('章节已保存')
  await confirm.or(success).first().waitFor()
  if (await confirm.isVisible()) await confirm.click()
  await success.waitFor()
  const [saved, history] = await snapshot()
  assert.equal(saved.raw_text, '阿旧来，灯亮。')
  assert.equal(history.length, before[1].length + 1)
  assert.deepEqual(await read(task), result)
  console.log(data.task_id, stage, before[1].length)
}
