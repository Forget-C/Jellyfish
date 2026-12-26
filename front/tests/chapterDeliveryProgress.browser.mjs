import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-delivery-progress-', port: 4616, apiPort: 8616,
})
const project = 'canvas-project', chapter = 'delivery-progress-chapter'
const excerpt = '窗外大雨。乙组。小王。'
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
try {
  await request(`${studio}/chapters`, 'POST', { id: chapter, project_id: project, index: 0, title: '码头', raw_text: excerpt })
  const page = await device()
  const base = studio + '/chapters/' + chapter
  const query = '?project_id=' + project
  const create = page.getByRole('button', { name: '创建画布', exact: true })
  for (const name of ['快速交付', '慢速交付', '丢失响应', '保存失败']) {
    const id = crypto.randomUUID()
    const path = base + '/storyboard-drafts/' + id
    const slow = name !== '快速交付'
    const draft = await request(path + query, 'PUT', { revision: 0, name, stage: 'configure',
      source_version: createHash('sha256').update(excerpt).digest('hex'),
      scenes: [{ id: 'rain', title: '下雨', span: { start: 0, end: 5 } },
        { id: 'other', title: '乙组', span: { start: 5, end: excerpt.length }, selected: false }] })
    const state = await request(path + '/generate' + query, 'POST', { revision: draft.revision })
    const scene = name === '慢速交付' ? 'other' : 'rain'
    await request(path + '/objects' + query + '&scene_id=' + scene + '&request_id=' + crypto.randomUUID(), 'POST')
    let item
    for (let i = 0; i < 100 && !item; i++) {
      await delay(150)
      item = (await request(path + '/cross-scene-objects' + query)).items[0]
    }
    assert.ok(item)
    const edited = name === '慢速交付' || name === '保存失败'
    const staged = await request(path + '/candidate-edits' + query, 'PUT', { revision: draft.revision,
      changes: { [scene]: { task_id: item.task_id, items: { [item.candidate.id]: edited
        ? { name: '雨中人', description: '暂存风衣', story_id: item.candidate.id, appearance_name: '雨天', reference_changed: true } : { selected: true } } } } })
    if (name === '保存失败') await request(path + '/temporary-edits' + query, 'PUT', { revision: staged.revision,
      inputs: { version: 0, opinions: {}, descriptions: { [state.runs[0].task_id]: { 0: '暂存镜头' } } } })
    const address = origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + id
    await page.goto(address)
    await page.getByText('待创建画布', { exact: true }).waitFor()
    await page.getByLabel('画布名称').and(page.locator(':enabled')).waitFor()
    assert.ok(await page.getByLabel('画布名称').isEditable())
    const discard = page.getByRole('button', { name: '放弃未确认修改并创建画布' })
    const confirmation = page.getByRole('dialog', { name: '尚未确认的修改' })
    const confirm = async () => {
      await confirmation.getByRole('button', { name: (scene === 'other' ? '乙组' : '下雨') + ' · 雨中人' }).waitFor()
      await confirmation.getByText('所属分组 · 形象 · 参考图 · 本场名称 · 描述', { exact: true }).waitFor({ timeout: 4000 })
      if (name === '保存失败') await confirmation.getByText('下雨 · 镜头 1').waitFor()
      await discard.click()
    }
    const progress = page.getByRole('navigation', { name: '场次进度' })
    const progressY = (await progress.boundingBox()).y
    const checkStatus = async (tab, message) => {
      const status = tab.getByRole('status').filter({ hasText: message })
      await status.waitFor()
      const label = await tab.getByLabel('画布名称').boundingBox()
      const box = await status.boundingBox()
      assert.ok(Math.abs(box.y + box.height / 2 - label.y - label.height / 2) < 8)
      if (tab === page) assert.equal((await progress.boundingBox()).y, progressY)
    }
    const control = api + '/test/runtime-controls'
    if (name === '保存失败') {
      const retry = page.getByRole('button', { name: '重试创建', exact: true })
      await page.route('**/storyboard-drafts/*/deliver?*', route => route.abort(), { times: 1 })
      await create.click()
      await confirm()
      await create.waitFor()
      const missing = await request(path + query)
      assert.equal(missing.revision, staged.revision)
      assert.ok(!missing.delivery_failed && !missing.delivering)
      await request(control, 'POST', { reject_canvas_receipts: true })
      await create.click()
      await confirm()
      await page.getByRole('button', { name: '创建失败', exact: true }).click()
      await page.getByText('创建画布失败，分镜成果已保留。', { exact: true }).waitFor()
      const failed = await request(path + query)
      assert.ok(failed.delivery_failed && !failed.delivering && !failed.delivered)
      assert.equal(failed.candidate_edits.rain.items[item.candidate.id].description, '暂存风衣')
      assert.equal(failed.temporary_edits.descriptions[state.runs[0].task_id][0], '暂存镜头')
      assert.equal(failed.runs[0].task_id, state.runs[0].task_id)
      assert.equal((await request(base + '/canvases' + query)).pagination.total, 3)
      assert.equal((await fetch(studio + '/generation-canvases/' + state.canvas_id + query)).status, 404)
      await page.getByRole('button', { name: '返回', exact: true }).click()
      await page.getByRole('button', { name: /保存失败.*重试创建/ }).click()
      await retry.waitFor()
      await page.getByLabel('画布名称').fill('重试沿用原画布')
      const renamed = page.waitForResponse(response => response.url().includes('/name?') && response.ok())
      await page.getByLabel('画布名称').press('Enter')
      await renamed
      assert.equal((await request(path + query)).name, '重试沿用原画布')
      await request(control, 'POST', { reject_canvas_receipts: false, pause_worker: true })
      await page.route('**/storyboard-drafts/*/deliver?*', async route => {
        assert.ok((await route.fetch()).ok())
        await route.abort()
      }, { times: 1 })
      const interrupted = page.waitForRequest('**/storyboard-drafts/*/delivery-check?*')
      await page.route('**/storyboard-drafts/*/delivery-check?*', route => route.abort(), { times: 1 })
      await retry.click()
      await confirm()
      await interrupted
      await page.getByText('正在确认画布创建结果', { exact: true }).waitFor()
      assert.equal(await retry.count(), 0)
      const legacy = 'storyboard-delivery:' + JSON.stringify([project, chapter, draft.id])
      await page.evaluate(({ key, legacy }) => {
        const pending = sessionStorage.getItem(key)
        if (!pending) throw new Error('missing pending delivery')
        sessionStorage.setItem(legacy, JSON.stringify(JSON.parse(pending).body ?? JSON.parse(pending)))
        sessionStorage.removeItem(key)
      }, { key: 'storyboard-delivery:' + JSON.stringify(['default', 'admin', project, chapter, draft.id]), legacy })
      const recovered = page.waitForResponse(res => res.url().includes('/delivery-check?') && res.ok())
      await page.reload()
      await recovered
      await page.waitForFunction(key => !sessionStorage.getItem(key), legacy)
      await request(control, 'POST', { pause_worker: false })
      await page.waitForURL('**/canvases/' + state.canvas_id)
      const delivered = await request(path + query)
      assert.deepEqual(delivered.delivered_tasks, { rain: state.runs[0].task_id })
      assert.equal((await request(base + '/canvases' + query)).pagination.total, 4)
      const saved = await request(studio + '/generation-canvases/' + state.canvas_id + query)
      assert.doesNotMatch(JSON.stringify(saved.document), /暂存镜头|暂存风衣|雨中人/)
      assert.equal(saved.document.name, '重试沿用原画布')
      continue
    }
    if (slow) await request(control, 'POST', { pause_worker: true })
    if (name === '丢失响应') {
      await page.route('**/storyboard-drafts/*/deliver?*', async route => {
        assert.ok((await route.fetch()).ok())
        await route.abort()
      }, { times: 1 })
      await page.route('**/storyboard-drafts/*/delivery-check?*', route => route.abort(), { times: 1 })
      const verify = async (tab, status = '正在确认画布创建结果') => {
        await checkStatus(tab, status)
        assert.ok(!await tab.getByLabel('画布名称').isEditable())
        assert.equal(await tab.getByRole('button', { name: /重试创建|接管编辑/ }).count(), 0)
      }
      const checked = page.waitForResponse(res => res.url().includes('/delivery-check?') && res.ok())
      await create.click()
      await verify(page)
      await checked
      await page.getByRole('button', { name: '返回', exact: true }).click()
      await page.getByRole('button', { name: /丢失响应.*正在创建画布/ }).click()
      await verify(page, '正在创建画布…')
      const other = await device()
      await other.goto(address)
      await verify(other, '正在创建画布…')
      await request(control, 'POST', { pause_worker: false })
      await other.waitForURL('**/canvases/' + state.canvas_id)
      await page.waitForURL('**/canvases/' + state.canvas_id)
      const delivered = await request(path + query)
      assert.deepEqual(delivered.delivered_tasks, { rain: state.runs[0].task_id })
      assert.equal((await request(base + '/canvases' + query)).pagination.total, 3)
      continue
    }
    const other = slow && await device()
    if (other) {
      await other.goto(address + '&step=configure')
      await other.getByRole('navigation', { name: '场次范围' }).waitFor()
      await other.getByRole('button', { name: '返回', exact: true }).click()
      await other.getByRole('button', { name: /慢速交付/ }).first().waitFor()
    }
    if (edited) {
      await create.click()
      await confirmation.getByRole('button', { name: '乙组 · 雨中人' }).waitFor({ timeout: 5000 })
      await confirmation.getByText('所属分组 · 形象 · 参考图 · 本场名称 · 描述', { exact: true }).waitFor({ timeout: 4000 })
      await confirmation.getByRole('button', { name: '乙组 · 雨中人' }).click()
      await page.getByRole('heading', { name: '雨中人 / 第 2 场 · 乙组' }).waitFor()
      assert.equal(await page.getByLabel('本场描述').inputValue(), '暂存风衣')
      assert.deepEqual((await request(path + query)).candidate_edits, staged.candidate_edits)
      await page.getByRole('button', { name: '分镜生成', exact: true }).click()
      await create.click()
      await confirmation.getByRole('button', { name: '返回处理' }).click()
      await page.getByRole('combobox', { name: '雨中人的项目参考' }).waitFor()
      await page.getByText('暂存风衣', { exact: true }).waitFor()
      await page.getByRole('button', { name: '返回拍摄准备', exact: true }).click()
    }
    const submitted = page.waitForResponse(res => res.url().includes('/deliver?'))
    await create.click()
    if (edited) await confirm()
    const response = await submitted
    assert.ok(response.ok(), await response.text())
    const canvas = '**/canvases/' + state.canvas_id
    if (!slow) {
      const destination = await Promise.race([
        page.waitForURL(canvas).then(() => 'canvas'),
        page.getByText('正在创建画布…', { exact: true }).waitFor().then(() => 'progress'),
      ])
      assert.equal(destination, 'canvas')
      const summary = await request(base)
      assert.equal(summary.has_shooting_plan, true)
      assert.equal(summary.undelivered_count, 0)
      await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter)
      const existing = page.getByRole('region', { name: '已有画布' })
      await existing.getByRole('link', { name, exact: true }).waitFor()
      assert.equal(await existing.getByRole('link').count(), 1)
      await existing.getByText(/共 2 场 · 已完成分镜 1 场 · 已加入画布 1 场/).waitFor({ timeout: 5000 })
      assert.equal(await page.getByRole('region', { name: '尚未交付' }).count(), 0)
      await existing.getByRole('link', { name, exact: true }).click()
      await page.waitForURL(canvas)
      assert.deepEqual(await request(base + '/storyboard-drafts' + query), [])
      assert.equal((await request(base + '/canvases' + query)).pagination.total, 1)
      continue
    }
    const readOnly = async tab => {
      await checkStatus(tab, '正在创建画布…')
      assert.ok(!await tab.getByLabel('画布名称').isEditable())
      assert.equal(await tab.getByRole('button', { name: '接管编辑' }).count(), 0)
      assert.equal(await tab.getByRole('button', { name: '创建画布', disabled: false }).count(), 0)
    }
    await readOnly(page)
    const current = await request(path + query)
    assert.ok(current.delivering && !current.delivered)
    const headers = { 'Content-Type': 'application/json', 'X-Storyboard-Window': response.request().headers()['x-storyboard-window'] }
    for (const [route, body] of [['editor', { action: 'take', epoch: 1 }],
      ['abandonment', { revision: current.revision, active: 0, completed: 1, has_results: true }],
      ['deliver', response.request().postDataJSON()]]) {
      assert.equal((await fetch(path + '/' + route + query, { method: 'POST', headers, body: JSON.stringify(body) })).status, 409)
    }
    await page.reload()
    await readOnly(page)
    await page.getByRole('button', { name: '返回', exact: true }).click()
    const entry = page.getByRole('button', { name: /慢速交付.*正在创建画布/ })
    await entry.waitFor()
    assert.equal(await page.getByRole('button', { name: '更多 · 慢速交付' }).count(), 0)
    await entry.click()
    await readOnly(page)
    await other.goto(address)
    await readOnly(other)
    await other.getByRole('navigation', { name: '场次进度' }).waitFor()
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await entry.waitFor()
    await request(base + '/storyboard-drafts/' + crypto.randomUUID() + query, 'PUT', {
      revision: 0, name: '新建方案', stage: 'configure', source_version: draft.source_version, scenes: draft.scenes,
    })
    await request(control, 'POST', { pause_worker: false })
    await other.waitForURL(canvas)
    await page.getByRole('button', { name: /新建方案/ }).first().waitFor()
    await page.getByRole('link', { name, exact: true }).waitFor()
    assert.equal((await request(base + '/canvases' + query)).pagination.total, 2)
    const saved = await request(studio + '/generation-canvases/' + state.canvas_id + query)
    assert.doesNotMatch(JSON.stringify(saved.document), /雨中人|暂存风衣/)
    await page.goto(address + '&task=' + state.runs[0].task_id)
    await page.waitForURL(canvas)
  }
  console.log('Chapter delivery progress passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
