import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-independent-', port: 4977, apiPort: 8977,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const parts = ['甲组。男人。', '乙组。林医生。', '甲组。爸爸。']
  const text = parts.join('')
  let end = 0
  const scenes = parts.map((part, i) => ({ id: 's' + i, title: '场景' + i, selected: true,
    span: { start: end, end: end += part.length } }))
  const chapters = studio + '/chapters'
  await send(chapters, { id: 'independent', project_id: 'canvas-project', index: 0, title: '身份', raw_text: text })
  const button = name => page.getByRole('button', { name, exact: true })
  for (const mode of ['本场选择', '本场详情', '全场', '放弃首场']) {
    const id = crypto.randomUUID()
    const path = chapters + '/independent/storyboard-drafts/' + id
    const query = '?project_id=canvas-project'
    const draft = await send(path + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
    await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
      targets: { s0: null, s1: null, s2: null } })
    const review = path + '/cross-scene-objects' + query
    let rows
    for (let i = 0; i < 80; i++) {
      rows = await send(review)
      if (rows.items.length === 3) break
      await delay(150)
    }
    assert.equal(rows.items.length, 3)
    const story = rows.items[0].candidate.id
    await send(path + '/candidate-edits' + query, { revision: rows.revision,
      changes: Object.fromEntries(rows.items.map(row => [row.scene_id, { task_id: row.task_id,
        items: { [row.candidate.id]: { story_id: story, selected: row.scene_id === 's1' } } }])) }, 'PUT')
    if (mode === '放弃首场') {
      await send(path + '/context' + query, { scope: 'references', scene_id: 's0', object_action: 'discard',
        object_task: rows.items[0].task_id, revision: (await send(review)).revision }, 'PUT')
      assert.deepEqual((await send(review)).items.map(row => row.story_id), [story, story])
    }
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=independent&draft=' + id + '&step=configure')
    if (mode === '全场' || mode === '放弃首场') {
      await button('全场对象管理').click()
      await page.getByLabel('选择场景1 · 林医生').waitFor()
      assert.ok(await button('确认采用（1）').isEnabled(), mode)
      await button('确认采用（1）').click()
      await button('确认采用').click()
      await page.getByText(mode === '全场' ? '已采用 1 · 未采用 2' : '已采用 1 · 未采用 1').waitFor()
    } else {
      await button('查看场次 · 场景1').click()
      if (mode === '本场详情') await button('查看林医生详情').click()
      const response = page.waitForResponse(res => res.url().includes('/context?') && res.request().method() === 'PUT')
      await button('确认采用').click()
      const result = await response
      assert.ok(result.ok(), await result.text())
    }
    await page.reload()
    const restored = await send(review)
    assert.deepEqual(restored.items.map(row => [row.story_id, row.adopted]), mode === '放弃首场'
      ? [[story, true], [story, false]] : [[story, false], [story, true], [story, false]])
  }
} finally { await cleanup() }
