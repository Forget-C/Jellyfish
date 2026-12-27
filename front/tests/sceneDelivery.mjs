// Run through backend/tests/agent_validation/scene_delivery_browser.py.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { storyboardRequests } from './browser-runtime.mjs'

const [api, output, blue] = process.argv.slice(2)
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({ cacheDir: join(output, 'vite'),
  server: { host: '127.0.0.1', port: 18276, strictPort: true, proxy: { '/api': api } } })
let browser, page
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const { send, headers } = storyboardRequests(page)
  const chapter = api + '/api/v1/studio/chapters/chapter'
  const raw_text = blue === 'question' ? '兄弟在店中交谈' : '起身。挥手。落座。蓝帽落地。红伞沾满雨滴。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  await send(chapter, { raw_text }, 'PATCH')
  const query = '?project_id=project'
  const button = name => page.getByRole('button', { name, exact: true })
  const url = server.resolvedUrls.local[0] + 'projects/project?tab=chapters'
  const open = async name => {
    await page.goto(url, { timeout: 45000 })
    await button('画布').click()
    await page.getByText(name, { exact: true }).click()
  }
  const create = async (name, scenes) => {
    const path = chapter + '/storyboard-drafts/' + randomUUID()
    await send(path + query, { revision: 0, name, stage: 'configure', scenes, source_version }, 'PUT')
    await open(name)
    return () => send(path + query)
  }
  const waitSignal = async signal => {
    for (let i = 0; i < 100 && !existsSync(join(output, signal)); i++) await new Promise(resolve => setTimeout(resolve, 100))
    assert.ok(existsSync(join(output, signal)))
  }
  if (blue === 'question') {
    const questionDraft = await create('待答重开', [{ id: 'a', title: '店内', span: { start: 0, end: raw_text.length } }])
    await button('生成分镜（1 场）').click()
    const suggestion = button('拒绝建议')
    await suggestion.waitFor({ timeout: 25000 })
    const [run] = (await questionDraft()).runs
    const question = run.history.pending_question
    assert.equal(question.suggestion, '两人面对面坐在桌旁。')
    await page.reload()
    await page.getByText('两人要坐下交谈吗？').first().waitFor()
    assert.deepEqual((await questionDraft()).runs[0].history.pending_question, question)
    await writeFile(join(output, 'waiting'), '')
    await waitSignal('paused')
    const response = page.waitForResponse(r => r.url().includes('/answer?'))
    await suggestion.click()
    assert.ok((await response).ok())
    await page.reload()
    await page.getByText("任务会话", { exact: true }).click()
    await page.getByText(/拒绝建议/).first().waitFor()
    const [answered] = (await questionDraft()).runs
    assert.equal(answered.task_id, run.task_id)
    assert.deepEqual(answered.history.messages.find(m => m.answered_question).answered_question, question)
  } else {
    const scenes = [...'abc'].map((id, i) => ({ id, title: '场景' + i, span: { start: i * 3, end: i * 3 + 3 } }))
    scenes[1].predecessor_id = 'a'
    scenes.push({ id: 'd', title: '雨夜', span: { start: 9, end: raw_text.length }, selected: false })
    const stopped = await create('局部停止', scenes)
    await button('生成分镜（3 场）').click()
    await button('取消任务').click()
    await button('重试本场').waitFor()
    assert.deepEqual((await stopped()).waiting_scene_ids, ['b'])
    await button('停止后续生成').click()
    await button('加入生成队列（1 场）').waitFor()
    assert.deepEqual((await stopped()).waiting_scene_ids, [])
    await writeFile(join(output, 'ready'), '')
    const read = await create('承接核对', scenes)
    await page.getByRole('group', { name: '场次 3', exact: true }).getByRole('checkbox').click()
    await button('生成分镜（2 场）').click()
    await button('处理待办（1）').click()
    assert.deepEqual((await read()).waiting_scene_ids, ['b'])
    await page.reload()
    await button('确认承接状态').click()
    await button('创建画布').waitFor()
    assert.deepEqual((await stopped()).runs.map(r => [r.scene_id, r.status]), [['a', 'cancelled'], ['c', 'succeeded']])
    const canvases = () => send(chapter + '/canvases' + query)
    assert.deepEqual((await canvases()).items, [])
    const accepted = await read()
    assert.deepEqual(accepted.runs.map(r => r.review_status), ['passed', 'passed'])
    assert.equal(accepted.runs[1].continuity.task_id, accepted.runs[0].task_id)
    const progress = page.getByRole('navigation', { name: '场次进度' })
    await progress.getByRole('button').filter({ hasText: '场景0' }).click()
    const description = page.getByLabel('场景0镜头 1 描述')
    if (!await description.isVisible()) await page.getByText(/^镜头 1 · /).click()
    await description.fill('转身。')
    await button('保存镜头描述').click()
    // 甲排队、乙仍完成时也是 1/2，等甲的核验结果明确后再重开。
    await page.getByText('承接依据有变化或无法核实，请重新核对').waitFor({ timeout: 25000 })
    await page.getByText('1/2', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('1/2', { exact: true }).waitFor()
    const revised = await read()
    assert.deepEqual(revised.runs.map(r => r.scene_id), ['a'])
    assert.notEqual(revised.runs[0].task_id, accepted.runs[0].task_id)
    assert.deepEqual(revised.waiting_scene_ids, [])
    const stale = await page.request.post(chapter + '/storyboard-drafts/' + revised.id + '/generate' + query, {
      headers: headers(), data: { revision: revised.revision, scene_id: 'b', request_id: randomUUID(),
        confirm_continuity: true, continuity: accepted.runs[1].continuity },
    })
    assert.equal(stale.status(), 409)
    for (const combined of [false, true]) {
      const name = combined ? '并修复' : '先确认'
      const rain = await create(name, scenes.map(s => ({ ...s, selected: s.id === 'd' })))
      await button('查看场次 · 雨夜').click()
      await send(chapter + '/storyboard-drafts/' + (await rain()).id + '/context' + query, {
        revision: (await rain()).revision, scene_id: 'd', scope: 'object', object_id: 'new',
        choices: { new: 'manual' }, expected_images: { new: blue }, object_kind: 'prop', object_action: 'add', object_name: '蓝帽',
      }, 'PUT')
      await page.reload()
      await button('生成分镜（1 场）').click()
      await button('查看红伞补漏详情').click()
      const [before] = (await rain()).runs
      assert.equal(before.review_status, 'blocked')
      if (!combined) {
        await button('仅确认对象').click()
        await page.getByText('已确认对象，草案尚未更新').waitFor()
        await page.reload()
        assert.equal((await rain()).runs[0].task_id, before.task_id)
        await button('查看红伞补漏详情').click()
      }
      await button(combined ? '确认并继续修复' : '继续修复').click()
      await button('创建画布').waitFor()
      await page.reload()
      await button('创建画布').waitFor()
      const result = await rain()
      assert.equal(result.runs[0].review_status, 'passed')
      assert.equal(result.runs[0].backfill[0].source_task_id, before.task_id)
      assert.deepEqual((await canvases()).items, [])
      if (combined) {
        await writeFile(join(output, 'delivering'), '')
        await waitSignal('checked')
        await button('创建画布').click()
        await page.waitForURL('**/canvases/' + result.canvas_id)
        await page.reload()
        await page.getByText('章节原文', { exact: true }).first().waitFor()
        assert.equal((await canvases()).items.length, 1)
        const { document } = await send(api + '/api/v1/studio/generation-canvases/' + result.canvas_id + query)
        assert.deepEqual(document.fixed_source.delivery.scenes.map(s => s.task_id), [null, null, null, result.runs[0].task_id])
        assert.ok(document.cards.some(c => c.file_id === blue))
      }
    }
  }
} catch (error) {
  console.error(error, await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
