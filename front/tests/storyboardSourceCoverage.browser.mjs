import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-source-coverage-', port: 5810, apiPort: 9810,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultNavigationTimeout(60000)
  const raw = '第一章\n正文\n---\n\n第一章：阿玉推门。\n漏拍。'
  const scene = excerpt => ({ excerpt, title: '推门', purpose: '进屋' })
  const controls = api + '/test/runtime-controls'
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'coverage', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: raw },
  })
  assert.ok(response.ok(), await response.text())
  await page.request.post(controls, { data: { sample_division: {
    scenes: [scene('正文'), scene('第一章：阿玉推门。')],
    source_notes: [{ excerpt: '---' }],
    shooting_notes: [{ text: '---', source_numbers: [1], scene_numbers: 'chapter', kind: 'explicit' }],
  } } })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await restoreDivision(page, studio, 'coverage')
  const result = page.waitForResponse(async r => r.request().method() === 'GET' && r.url().includes('/analysis?')
    && (await r.json()).data?.status === 'succeeded')
  await button('智能划分').click()
  const preview = (await (await result).json()).data
  assert.deepEqual(preview.candidates.map(s => raw.slice(s.span.start, s.span.end)), ['第一章：阿玉推门。'])
  assert.deepEqual(preview.shooting_notes, [])
  await page.getByText('1 场 · 待确认 · 未覆盖 3 字').waitFor()
  await button('定位未覆盖原文').click()
  await page.getByText('漏拍。', { exact: true }).first().waitFor()

  const { send } = storyboardRequests(page, controls)
  let chapterIndex = 1
  const analyze = async (id, raw_text, sample_division) => {
    await send(controls, { sample_division })
    await send(studio + '/chapters', { id, project_id: 'canvas-project', title: id, index: ++chapterIndex, raw_text })
    const url = studio + '/chapters/' + id + '/storyboard-drafts/' + crypto.randomUUID() + '/analysis?project_id=canvas-project'
    await send(url, { revision: 0, source_version: createHash('sha256').update(raw_text).digest('hex'), scenes: [], stage: 'division' })
    for (let i = 0; i < 80; i++) {
      const data = await send(url)
      if (!['queued', 'running'].includes(data.status)) return data
      await delay(100)
    }
    assert.fail('划分未完成')
  }
  // 补分析与划分分别计量，保留原划分、纠错和局部补缺的请求上限。
  const divided = async () => {
    const { model_invocations, division_readings } = await send(controls)
    assert.equal(division_readings.length, chapterIndex)
    return model_invocations - division_readings.length
  }
  const requestsAfterGap = await divided()
  assert.equal(requestsAfterGap, 3)
  const first = '第1场 门外\n镜1 推门。\n场记：右手。\n镜2 推门。'
  const next = '第2场 门内\n镜3 转身。'
  const script = first + '\n' + next
  const split = await analyze('shots', script, {
    scenes: [scene('第1场 门外\n镜1 推门。'), scene('镜2 推门。'), { ...scene(next), predecessor_number: 2, continuity_reason: '接推门' }],
    source_notes: [{ excerpt: '场记：右手。', category: 'continuity' }],
    shooting_notes: [{ text: '右手。', source_numbers: [1], scene_numbers: [2], kind: 'explicit' }],
  })
  assert.deepEqual(split.candidates.map(s => script.slice(s.span.start, s.span.end)), [first, next])
  assert.equal(split.candidates[1].predecessor_id, split.candidates[0].id)
  assert.deepEqual(split.shooting_notes[0].scene_ids, [split.candidates[0].id])

  const dialogue = '第3场\n阿玉：来。\n   来。\n第2场\n转身。'
  const reordered = await analyze('dialogue', dialogue, {
    scenes: [scene('第3场 阿玉：来。 来。'), scene('第2场\n转身。')],
  })
  assert.equal(reordered.status, 'succeeded')
  assert.deepEqual(reordered.candidates.map(s => dialogue.slice(s.span.start, s.span.end)),
    ['第3场\n阿玉：来。\n   来。', '第2场\n转身。'])
  assert.deepEqual(reordered.uncertain_scene_ids, [reordered.candidates[1].id])

  assert.equal(await divided(), requestsAfterGap + 2)
  const duplicate = await analyze('duplicate', '来。转身。', { scenes: [scene('来。'), scene('来。转身。')] })
  assert.equal(duplicate.status, 'failed')
  const structure = await analyze('empty', '第3章\n正文\n———', { scenes: [] })
  assert.equal(structure.status, 'succeeded')
  assert.deepEqual(structure.candidates, [])
  assert.equal(structure.source_notes.length, 3)
  const before = await divided()
  assert.equal(before, requestsAfterGap + 5)
  const middle = '第2场 门口。'
  const third = '第3场 屋里。'
  const fixed = await analyze('middle', ['第1场 走近。', middle, third].join('\n'), {
    scenes: [scene('第1场 走近。'), { ...scene(third), predecessor_number: 1, continuity_reason: '呼应' }],
    local: { scenes: [scene(middle)] },
  })
  assert.equal(fixed.candidates.length, 3)
  assert.equal(fixed.candidates[2].predecessor_id, fixed.candidates[0].id)
  assert.equal(await divided(), before + 2)
} finally {
  await cleanup()
}
