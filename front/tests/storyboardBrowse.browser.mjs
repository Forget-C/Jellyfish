import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reading-position-', port: 4926, apiPort: 8926, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1660, height: 750 } })
  const query = '?project_id=canvas-project'
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const chapter = studio + '/chapters/browse'
  const text = '风起。'.repeat(1500)
  await send(studio + '/chapters', { id: 'browse', project_id: 'canvas-project', index: 0, title: '恢复', raw_text: text })
  const draft = async () => {
    const id = crypto.randomUUID()
    const path = chapter + '/storyboard-drafts/' + id
    const initial = await send(path + query, { revision: 0, stage: 'configure', scenes: [
      { id: 'a', title: '甲', span: { start: 0, end: 2100 } }, { id: 'b', title: '乙', span: { start: 2100, end: text.length } },
    ], source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
    const state = await send(path + '/context' + query, { revision: initial.revision, scene_id: 'a',
      shooting_notes: Array.from({ length: 12 }, (_, i) => ({ id: 'n' + i, text: '注意视点' + i })) }, 'PUT')
    return { path, state, url: origin + '/projects/canvas-project?tab=chapters&canvases=browse&draft=' + id + '&step=configure' }
  }
  const first = await draft()
  const second = await draft()
  const button = name => page.getByRole('button', { name, exact: true })
  const source = page.getByRole('region', { name: '原文正文' })
  const notes = page.getByRole('region', { name: '解释列表' })
  const move = async (region, top) => {
    await region.evaluate((node, value) => new Promise(resolve => {
      node.addEventListener('scroll', () => resolve(), { once: true })
      node.scrollTop = value
    }), top)
  }
  const expectTop = async (region, top) => assert.equal(await region.evaluate(node => node.scrollTop), top)
  await page.goto(first.url)
  await button('原文与解释').click()
  await move(source, 320)
  await move(notes, 175)
  await button('查看场次 · 乙').click()
  await expectTop(source, 0)
  await move(source, 160)
  await button('查看场次 · 甲').click()
  await expectTop(source, 320)
  await expectTop(notes, 175)
  await page.getByRole('combobox', { name: '原文范围' }).click()
  await page.getByText('全章原文', { exact: true }).last().click()
  await move(source, 600)
  await button('查看场次 · 乙').click()
  await source.getByText(text.slice(2100), { exact: true }).waitFor()
  assert.ok(await source.evaluate(node => node.scrollTop > 600))
  await page.getByRole('combobox', { name: '原文范围' }).click()
  await page.getByText('本场原文', { exact: true }).last().click()
  await expectTop(source, 160)
  await button('场次划分').click()
  await button('分镜配置').click()
  await button('返回对象').waitFor()
  await page.goto(second.url)
  await button('原文与解释').click()
  await expectTop(source, 0)
  await move(source, 70)
  await page.goBack()
  await button('返回对象').waitFor()
  await button('查看场次 · 甲').click()
  await expectTop(source, 320)
  await page.goForward()
  await button('返回对象').waitFor()
  await expectTop(source, 70)
  await page.reload()
  await button('返回对象').waitFor({ timeout: 5000 })
  await expectTop(source, 70)
  await button('返回').click()
  await page.waitForURL(url => !url.searchParams.has('draft'), { timeout: 4000 })
  const other = await device()
  await other.goto(first.url)
  const switchView = other.getByRole('button', { name: '原文与解释' })
  const take = other.getByRole('button', { name: '接管编辑', exact: true })
  await switchView.and(other.locator(':enabled')).or(take).first().waitFor()
  if (await take.isVisible()) await take.click()
  await switchView.click()
  await expectTop(other.getByRole('region', { name: '原文正文' }), 0)
  await other.goto(first.url + '&scene=b')
  await other.getByRole('button', { name: '查看场次 · 乙' }).and(other.locator('[aria-current=true]')).waitFor()
  await other.goto(first.url + '&scene=removed')
  await other.getByText('指定场次已移除或已重新划分').waitFor()
  await other.getByRole('button', { name: '返回当前进度' }).click()
  await other.getByRole('button', { name: '返回对象' }).waitFor()
  for (const { path, state } of [first, second]) {
    const read = await send(path + query)
    assert.equal(read.revision, state.revision)
    assert.deepEqual(read.runs, [])
    assert.deepEqual(read.shooting_notes, state.shooting_notes)
  }
} finally { await cleanup() }
