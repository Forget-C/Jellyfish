// Run through backend/tests/agent_validation/three_scene_browser.py.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { storyboardRequests } from './browser-runtime.mjs'

const [api, output] = process.argv.slice(2)
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({ cacheDir: join(output, 'vite'),
  server: { host: '127.0.0.1', port: 18275, strictPort: true, proxy: { '/api': api } } })
let browser, page
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(18000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const { send } = storyboardRequests(page)
  const chapter = api + '/api/v1/studio/chapters/chapter'
  const raw_text = '红伞举起。蓝帽落地。红伞落地。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const source_classifications = [{ id: 'body', start: 0, end: raw_text.length, excerpt: raw_text, category: '剧情正文' }]
  await send(chapter, { raw_text, source_classifications }, 'PATCH')
  const path = chapter + '/storyboard-drafts/' + randomUUID()
  const query = '?project_id=project'
  const scenes = [...'abc'].map((id, i) => ({ id, title: '场景' + i, span: { start: i * 5, end: i * 5 + 5 } }))
  await send(path + query, { revision: 0, name: '雨夜', stage: 'division', scenes, source_version }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  const read = () => send(path + query)
  const review = () => send(path + '/cross-scene-objects' + query)
  const url = server.resolvedUrls.local[0] + 'projects/project?tab=chapters'
  await page.goto(url, { timeout: 45000 })
  await button('画布').click()
  await page.getByText('雨夜', { exact: true }).click()
  await button('确认划分').click()
  await button('查看场次 · 场景0').click()
  await button('原文与解释').click()
  await button('编辑本场补充').click()
  await page.getByLabel('本场补充', { exact: true }).fill('保持低机位')
  await button('保存本场补充').click()
  await button('编辑本场补充').waitFor()
  await page.reload()
  await page.getByText('保持低机位', { exact: true }).waitFor()
  assert.equal((await read()).contexts.a.note, '保持低机位')
  await button('返回对象').click()
  await button('批量提取对象').click()
  await writeFile(join(output, 'prepared'), '')
  const accepted = page.waitForResponse(response => response.url().includes('/object-batch') && response.request().method() === 'POST')
  await button('提取所选（3 场）').click()
  const initial = (await (await accepted).json()).data
  const task = (id, action = 'result') => send(api + '/api/v1/film/tasks/' + id + '/' + action)
  assert.equal((await task(initial.object_task_ids.c, 'status')).stage, 'waiting_chapter_clues')
  await writeFile(join(output, 'release-clues'), '')
  await button('重试提取 · 场景1').waitFor()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 120))
    }
    assert.fail('未收到整理报告')
  }
  await until(async () => (await review()).report?.id)
  const before = await read()
  const original = await review()
  assert.equal(original.items.length, 2)
  assert.ok(original.items[0].story_id && original.items[0].story_id === original.items[1].story_id)
  await button('全场对象管理').click()
  const more = button('场景0 · 红伞的更多操作')
  const member = page.getByRole('article', { name: '场景0 · 红伞' })
  await more.or(member).first().waitFor()
  if (!await more.isVisible()) await member.getByText('红伞', { exact: true }).click()
  await more.click()
  const saved = page.waitForResponse(response => response.url().includes('/cross-scene-objects') && response.request().method() === 'POST')
  await page.getByRole('menuitem', { name: '移出此组' }).click()
  assert.ok((await saved).ok())
  const split = (await review()).items
  assert.notEqual(split[0].story_id, split[1].story_id)
  await page.goto(url)
  await button('画布').click()
  await page.getByText('雨夜', { exact: true }).click()
  await button('重试提取 · 场景1').click()
  await until(async () => {
    const next = (await review()).report?.id
    return next && next !== original.report.id
  })
  const after = await read()
  assert.notEqual(after.object_task_ids.b, before.object_task_ids.b)
  await page.reload()
  await button('批量提取对象').waitFor()
  const final = await review()
  assert.equal(final.undo, null)
  assert.deepEqual(final.items.map(item => item.scene_id).sort(), ['a', 'b', 'c'])
  assert.ok(final.items.every(item => !item.adopted))
  assert.deepEqual((await read()).object_task_ids, after.object_task_ids)
  assert.deepEqual(final.items.filter(item => item.scene_id !== 'b').map(item => item.story_id), split.map(item => item.story_id))
  assert.deepEqual(before.object_task_ids, initial.object_task_ids)
  assert.deepEqual(after.object_task_ids, { ...before.object_task_ids, b: after.object_task_ids.b })
  const ids = [...Object.keys(initial.clue_tasks), ...Object.values(before.object_task_ids), original.report.id, after.object_task_ids.b, final.report.id]
  assert.equal(ids.length, 7)
  for (const id of ids) {
    const result = await task(id)
    console.log(id, result.status, result.usage.plan.requests)
    assert.equal(result.status, id === before.object_task_ids.b ? 'failed' : 'succeeded')
    assert.equal(result.usage.plan.requests, 7)
    assert.equal(Object.values(result.usage.stages).reduce((sum, stage) => sum + stage.requests, 0), 1)
    if (id === original.report.id) {
      assert.deepEqual(result.result.sources, initial.object_task_ids)
      assert.deepEqual(result.result.excluded_scenes, ['b'])
    }
    if (id === final.report.id) assert.deepEqual(result.result.sources, { b: after.object_task_ids.b })
  }
} catch (error) {
  console.error(error, await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
