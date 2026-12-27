// Run through backend/tests/agent_validation/preparation_browser.py.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { storyboardRequests } from './browser-runtime.mjs'

const [api, output] = process.argv.slice(2)
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({ cacheDir: join(output, 'vite'),
  server: { host: '127.0.0.1', port: 18202, strictPort: true, proxy: { '/api': api } } })
let browser, page
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(18000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const { send } = storyboardRequests(page)
  const chapter = api + '/api/v1/studio/chapters/chapter'
  const raw_text = '雨停。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const source_explanations = [{ id: 'manual', policy_version: 2, excerpt: '', text: '雨指春雨', source_version }]
  await send(chapter, { raw_text, source_explanations }, 'PATCH')
  const draft = () => chapter + '/storyboard-drafts/' + randomUUID()
  const query = '?project_id=project'
  const target = draft()
  const other = draft()
  const create = (path, name, scenes) => send(path + query, { revision: 0, name, stage: 'division', scenes, source_version }, 'PUT')
  const first = await create(target, '雨夜甲', [])
  const second = await create(other, '雨夜乙', [{ id: 'other', title: '场次 1', span: { start: 0, end: 3 } }])
  const read = () => send(target + query)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await page.goto(server.resolvedUrls.local[0] + 'projects/project?tab=chapters', { timeout: 45000 })
  await click('画布')
  await click('新建拍摄方案')
  await page.getByText('尚未采用正式剧本', { exact: true }).waitFor()
  await click('返回画布列表')
  await page.getByText('雨夜甲', { exact: true }).click()
  await page.getByText('还没有场次', { exact: true }).waitFor()
  await page.getByLabel('键盘／触屏选择').locator('xpath=ancestor::label').click()
  const input = page.getByLabel('键盘或触屏选择原文')
  await input.press('Home')
  for (let i = 0; i < raw_text.length; i++) await input.press('Shift+ArrowRight')
  await click('添加场次')
  await page.getByText('已保存', { exact: true }).waitFor()
  await click('确认划分')
  await click('查看场次 · 场次 1')
  await click('原文与解释')
  await click('添加')
  await page.getByRole('menuitem', { name: '添加全章解释' }).click()
  await page.getByLabel('解释内容').fill('保持侧光')
  await click('保存共享解释')
  await click('编辑本场补充')
  await page.getByLabel('本场补充', { exact: true }).fill('保持低机位')
  await click('保存本场补充')
  await page.getByRole('button', { name: '编辑本场补充' }).waitFor()
  await page.reload()
  await page.getByRole('button', { name: '返回对象' }).waitFor()
  const saved = await read()
  assert.equal(saved.name, '雨夜甲')
  assert.equal(saved.id, first.id)
  assert.notEqual(saved.id, second.id)
  assert.equal(saved.source_version, source_version)
  assert.deepEqual(saved.current_explanations.map(row => row.text), ['雨指春雨'])
  assert.deepEqual(saved.shooting_notes.map(row => row.text), ['保持侧光'])
  assert.equal(saved.scenes[0].title, second.scenes[0].title)
  assert.equal(saved.contexts[saved.scenes[0].id].note, '保持低机位')
  assert.deepEqual(saved.runs, [])
  await page.getByText('保持低机位', { exact: true }).waitFor()
  assert.ok(saved.revision > first.revision)
  assert.equal(saved.canvas_id, first.canvas_id)
  assert.equal(saved.canvas_id, null)
  const sibling = await send(other + query)
  assert.equal(sibling.revision, second.revision)
  assert.doesNotMatch(JSON.stringify(sibling), /保持低机位/)
  assert.equal((await page.request.get(target + '?project_id=other')).status(), 404)
  await send(chapter, { raw_text: '春雨停。' }, 'PATCH')
  await send(chapter + '/history')
  const preview = await send(target + '/sync-preview' + query)
  assert.ok(preview.version)
  assert.equal((await read()).raw_text, raw_text)
} catch (error) {
  console.error(error, await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
