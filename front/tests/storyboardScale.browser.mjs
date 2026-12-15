import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const output = process.env.JELLYFISH_BROWSER_OUTPUT
for (const [size, total] of [[5, 50], [20, 200], [60, 800], [100, 1500]]) {
  if (process.argv[2] && size !== Number(process.argv[2])) continue
  if (output) process.env.JELLYFISH_BROWSER_OUTPUT = join(output, String(size))
  await verify(size, total)
}

async function verify(size, total) {
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'jellyfish-scale-', port: 5600 + size, apiPort: 9600 + size,
    env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SCALE: '1', CANVAS_TEST_INPUT_TOKENS: '65536' },
  })
  try {
    const page = await device({ viewport: { width: 1600, height: 1000 } })
    page.setDefaultTimeout(60000)
    let windowId
    page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
    const path = studio + '/chapters/scale/storyboard-drafts/' + crypto.randomUUID()
    const query = '?project_id=canvas-project'
    const send = async (url, data, method = data ? 'POST' : 'GET') => {
      const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
      assert.ok(response.ok(), (await response.text()).slice(0, 500))
      return (await response.json()).data
    }
    const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
    const control = async data => assert.ok((await page.request.post(api + '/test/runtime-controls', { data, maxRetries: 1 })).ok())
    const sources = {}
    let raw = ''
    const scenes = Array.from({ length: size }, (_, index) => {
      const rows = Array.from({ length: Math.floor(total / size) + Number(index < total % size) }, (_, member) => {
        const name = '旅客' + index + '号' + member + '位'
        const evidence = !member && [0, size - 1].includes(index) ? '左眉有疤' : '入场'
        return { name, excerpt: name + evidence + '。', kind: 'character', description: evidence }
      })
      const text = '甲组。' + rows.map(row => row.excerpt).join('')
      sources[text] = rows
      const start = raw.length
      raw += text
      return { id: 's' + index, title: '车站' + index, span: { start, end: raw.length } }
    })
    await control({ organization_sources: sources, report_mode: 'pairs', pause_worker: true })
    await send(studio + '/chapters', { id: 'scale', project_id: 'canvas-project', index: 0, title: '车站', raw_text: raw })
    await send(path + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
    await button('提取对象').click()
    await button('排队中').click()
    await page.getByRole('menuitem', { name: '取消提取' }).click()
    await button('重新提取').waitFor()
    await page.reload()
    await button('重新提取').waitFor()
    await control({ pause_worker: false })
    const before = await calls()
    const start = Date.now()
    await button('批量提取对象').click()
    await button('提取所选（' + size + ' 场）').click()
    let done = false
    for (let attempt = 0; attempt < 300; attempt++) {
      await delay(600)
      const draft = await send(path + query)
      if (Object.values(draft.object_task_statuses).filter(state => state === 'succeeded').length === size &&
          !Object.keys(draft.organization_tasks).length) { done = true; break }
    }
    assert.ok(done, '批量提取或整理未完成')
    const elapsed = Date.now() - start
    const data = await calls()
    const { organization_calls: batches, note_objects: objects, clue_calls: analysis, repairs } = data
    assert.equal(analysis.length, 1)
    assert.equal(objects.length, size)
    assert.equal(new Set(objects.map(item => item.sequence_id)).size, size)
    assert.equal(repairs, 0)
    assert.equal(data.model_invocations, 1 + size + batches.length)
    const seen = new Set()
    let memberVisits = 0
    for (const batch of batches) {
      for (const scene of batch.scene_context) assert.ok(sources[scene.text])
      for (const item of batch.organization_members) {
        assert.ok(batch.scene_context.find(scene => scene.scene === item.scene).text.includes(item.excerpt))
        seen.add(item.id)
        memberVisits++
      }
    }
    assert.equal(seen.size, total)
    const review = await send(path + '/cross-scene-objects' + query)
    assert.equal(review.items.length, total)
    const paired = review.items.filter(item => item.candidate.excerpt.includes('左眉有疤'))
    assert.equal(paired.length, 2)
    assert.ok(paired[0].story_id && paired[0].story_id === paired[1].story_id)
    // 模拟场次进度读完后，全场概览拿到更新的草稿修订。
    if (size === 5) {
      await page.reload()
      await button('重新提取').waitFor()
      const member = review.items[1]
      await send(path + '/candidate-edits' + query, { revision: review.revision, changes: {
        [member.scene_id]: { task_id: member.task_id, items: { [member.candidate.id]: { description: '人工保留' } } },
      } }, 'PUT')
    }
    const open = Date.now()
    await button('全场对象管理').click()
    const summary = page.getByRole('status', { name: '对象与分组' })
    await page.getByText('对象 ' + total + ' · 分组 ' + (total - 1), { exact: true }).waitFor()
    const search = page.getByRole('textbox', { name: '搜索对象' })
    const loaded = Date.now()
    const last = review.items.at(-1).candidate.name
    await search.fill(last)
    assert.match(await summary.innerText(), /匹配 · 对象 1\//)
    await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: new RegExp('^' + last) }).click()
    const found = Date.now()
    const batch = page.getByRole('button', { name: /^(已确认 0\/|批量确认（)/ })
    await batch.click({ timeout: 7000 })
    await button('确认（1）').waitFor()
    await button('取消').click()
    await batch.waitFor()
    assert.equal(await button('确认（1）').count(), 0)
    const cancelled = Date.now()
    await page.reload()
    await search.waitFor()
    assert.equal(await search.inputValue(), last)
    assert.equal((await calls()).model_invocations, data.model_invocations)
    console.log(JSON.stringify({ size, total, elapsed, sql: data.sql_queries - before.sql_queries,
      repeatedReads: data.repeated_reads - before.repeated_reads, concurrency: data.extraction_peak,
      analysis: analysis.length, extracted: objects.length, batches: batches.length, memberVisits, repairs, retries: objects.length - size,
      open: loaded - open, search: found - loaded, selectCancel: cancelled - found, reload: Date.now() - cancelled }))
  } finally {
    await cleanup()
  }
}
