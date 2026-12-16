import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-ambiguity-', port: 5753, apiPort: 9753, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const chapter = studio + '/chapters/choice'
  const query = '?project_id=canvas-project'
  const raw_text = '甲乙。起身。转身。林渡。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const source_identities = [{ id: 'lin', name: '林渡', start: 9, end: 11, excerpt: '林渡', source: 'manual',
    mentioned_only: false, references: ['起身', '转身'].map((excerpt, i) => ({
      start: 3 + i * 3, end: 5 + i * 3, excerpt, targets: ['lin'], concealed: true,
    })) }]
  await send(studio + '/chapters', { id: 'choice', project_id: 'canvas-project', title: '选择', index: 0,
    raw_text, source_identities })
  const id = randomUUID()
  const draft = chapter + '/storyboard-drafts/' + id
  const scenes = [{ id: 'one', title: '动作一', span: { start: 3, end: 6 } },
    { id: 'two', title: '动作二', span: { start: 6, end: 9 } },
    { id: 'three', title: '揭示', span: { start: 9, end: 12 }, selected: false }]
  await send(draft + query, { revision: 0, stage: 'configure', source_version, scenes,
    source_notes: [{ id: 'cast', category: 'excluded', span: { start: 0, end: 3 } }] }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=choice&draft=' + id)
  await page.locator('#storyboard-scene-one').waitFor({ timeout: 45000 })
  const read = () => send(draft + query)
  for (const scene_id of ['one', 'two']) {
    await send(draft + '/generate' + query, { revision: (await read()).revision, scene_id })
    for (let i = 0; i < 100; i++) {
      const run = (await read()).runs.find(r => r.scene_id === scene_id)
      if (run?.review_status === 'passed') break
      assert.ok(i < 99, JSON.stringify(run))
      await delay(150)
    }
  }
  // 场内空行使旧镜头的逐字依据失效，应在同步预览中列出，不能留到交付时才报错。
  await send(chapter, { raw_text: raw_text.replace('起身。', '起身\n\n。') }, 'PATCH')
  const changed = await send(draft + '/sync-preview' + query)
  assert.deepEqual(changed.results, ['one'])
  const prefix = '天还没有亮。屋外下着雨。'
  await send(chapter, { raw_text: prefix + raw_text }, 'PATCH')
  const preview = await send(draft + '/sync-preview' + query)
  assert.deepEqual(preview.direct, [])
  await send(draft + '/sync' + query, { request_id: randomUUID(), version: preview.version, choices: {} })
  const current = await read()
  await send(draft + '/deliver' + query, { revision: current.revision, canvas_id: current.canvas_id,
    task_ids: current.runs.map(run => run.task_id) })
  const canvas = studio + '/generation-canvases/' + current.canvas_id + query
  const { storyboard, cards } = (await send(canvas)).document
  const notes = cards.filter(card => card.text?.includes('不得揭示'))
  assert.equal(notes.length, 2)
  for (const [i, excerpt] of ['起身。', '转身。'].entries()) {
    const card = notes.find(c => c.text.includes(excerpt.slice(0, 2)))
    const origin = storyboard.origins[card.id]
    assert.equal(origin.sources[0].excerpt, excerpt)
    assert.deepEqual(origin.applicability.shot_ids, storyboard.scenes[i].shot_ids)
  }
} finally {
  await cleanup()
}
