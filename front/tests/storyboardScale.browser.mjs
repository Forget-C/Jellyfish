import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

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
    const { send } = storyboardRequests(page)
    const path = studio + '/chapters/scale/storyboard-drafts/' + crypto.randomUUID()
    const query = '?project_id=canvas-project'
    const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
    const control = async data => assert.ok((await page.request.post(api + '/test/runtime-controls', { data, maxRetries: 1 })).ok())
    const sources = {}
    let raw = ''
    const scenes = Array.from({ length: size }, (_, index) => {
      const rows = Array.from({ length: Math.floor(total / size) + Number(index < total % size) }, (_, member) => {
        const name = '旅客' + index + '号' + member + '位'
        const evidence = !member && [0, size - 1].includes(index) ? '左眉有疤'
          : size === 5 && member === 2 && index < 2 ? '戴红帽手捧蓝花' : '入场'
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
    const attempts = new Set()
    const ranges = []
    const reviewObjects = () => send(path + '/cross-scene-objects' + query)
    let previous = 0
    for (let attempt = 0; attempt < 300; attempt++) {
      await delay(600)
      const draft = await send(path + query)
      for (const [id, status] of Object.entries(draft.organization_tasks)) {
        if (status !== 'failed') continue
        const task = await send(api + '/api/v1/film/tasks/' + id + '/result')
        if (attempts.has(id)) continue
        attempts.add(id)
        const count = (await calls()).organization_calls.length
        const spent = Object.values(task.usage.stages).reduce((n, stage) => n + stage.requests, 0)
        assert.equal(count - previous, spent)
        assert.ok(spent > 0 && spent <= 12)
        ranges.push(spent)
        previous = count
        const partial = await reviewObjects()
        assert.equal(partial.items.length, total)
        assert.ok(partial.report.entries.some(entry => entry.reason === 'failed'))
        await button('整理达到限额').click({ timeout: 5000 })
        const limit = page.getByRole('dialog', { name: '整理达到限额' })
        assert.match(await limit.innerText(), /已完成 .* 批，剩余 [1-9]/)
        await limit.getByRole('button', { name: '追加额度并继续' }).click()
      }
      if (Object.values(draft.object_task_statuses).filter(state => state === 'succeeded').length === size &&
          !Object.keys(draft.organization_tasks).length) { done = true; break }
    }
    assert.ok(done, '批量提取或整理未完成')
    const elapsed = Date.now() - start
    const data = await calls()
    const { organization_calls: batches, note_objects: objects, clue_calls: analysis, format_repairs: repairs } = data
    assert.equal(analysis.length, 1)
    assert.equal(objects.length, size)
    assert.equal(new Set(objects.map(item => item.sequence_id)).size, size)
    assert.equal(repairs, 0)
    assert.equal(data.model_invocations, 1 + size + batches.length)
    ranges.push(batches.length - previous)
    assert.ok(ranges.at(-1) <= 12)
    const signature = batch => batch.organization_members.map(item => item.id).sort().join(',')
    assert.equal(new Set(batches.map(signature)).size, batches.length)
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
    const review = await reviewObjects()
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
    await button('筛选').click()
    await page.getByRole('group', { name: '筛选', exact: true }).getByLabel('全部类型').click()
    await page.getByText('人物', { exact: true }).filter({ visible: true }).last().click()
    await button('筛选（1）').click()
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
    await button('最近整理报告').click()
    await page.getByRole('region', { name: '最近整理报告' }).waitFor()
    await button('返回对象').click()
    assert.equal((await calls()).model_invocations, data.model_invocations)
    const reload = Date.now() - cancelled
    if (size === 5) {
      await search.fill('')
      await control({ report_mode: 'more-pairs' })
      await button('重新整理').click()
      await button('开始整理').click()
      for (let i = 0; i < 40 && !(await reviewObjects()).undo; i++) await delay(150)
      const changed = await reviewObjects()
      assert.ok(changed.undo)
      const beforeUndo = (await calls()).model_invocations
      await button('最近整理报告').click()
      await button('撤销上次整理').click()
      await button('确认撤销').click()
      for (let i = 0; i < 40 && (await reviewObjects()).undo; i++) await delay(150)
      const restored = await reviewObjects()
      assert.equal(restored.items[1].candidate.description, '人工保留')
      assert.deepEqual(restored.items.map(item => item.story_id), review.items.map(item => item.story_id))
      assert.equal((await calls()).model_invocations, beforeUndo)
    }
    if (size === 20) {
      await search.fill('')
      await control({ report_mode: 'exhaust-tools' })
      await button('重新整理').click()
      await button('开始整理').click()
      let id
      for (let i = 0; i < 40; i++) {
        const tasks = (await send(path + query)).organization_tasks
        id = Object.keys(tasks).find(key => tasks[key] === 'failed')
        if (id) break
        await delay(150)
      }
      assert.ok(id, '第17次工具调用应被拒绝')
      const task = await send(api + '/api/v1/film/tasks/' + id + '/result')
      assert.match(task.result.stop_reason, /任务工具次数已达上限/)
      assert.equal(task.usage.stages.semantic.tools, 16)
      assert.equal((await calls()).model_invocations - data.model_invocations, 2)
      assert.equal((await reviewObjects()).items.length, total)
    }
    console.log(JSON.stringify({ size, total, elapsed, sql: data.sql_queries - before.sql_queries,
      repeatedReads: data.repeated_reads - before.repeated_reads, concurrency: data.extraction_peak,
      requests: data.model_invocations, ranges, additions: attempts.size, analysis: analysis.length,
      extracted: objects.length, batches: batches.length, memberVisits, repairs, extractionRetries: objects.length - size,
      open: loaded - open, search: found - loaded, selectCancel: cancelled - found, reload }))
  } finally {
    await cleanup()
  }
}
