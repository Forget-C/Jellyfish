import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-sync-', port: 5563, apiPort: 9563, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const chapter = studio + '/chapters/choice'
  const query = '?project_id=canvas-project'
  const raw_text = '甲乙。起身。转身。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const source_identities = ['甲', '乙'].map((name, i) => ({
    id: ['a', 'b'][i], name, start: i, end: i + 1, excerpt: name, source: 'manual', mentioned_only: false,
    references: i ? [] : [{ start: 3, end: 5, excerpt: '起身', targets: ['a', 'b'], certainty: '多候选',
      evidence: [{ start: 0, end: 2, excerpt: '甲乙' }] }],
  }))
  await send(studio + '/chapters', { id: 'choice', project_id: 'canvas-project', title: '选择', index: 0,
    raw_text, source_identities })
  const id = randomUUID()
  const draft = chapter + '/storyboard-drafts/' + id
  const scenes = [{ id: 'one', title: '动作一', span: { start: 3, end: 6 } },
    { id: 'two', title: '动作二', span: { start: 6, end: 9 } }]
  await send(draft + query, { revision: 0, stage: 'configure', source_version, scenes,
    source_notes: [{ id: 'cast', category: 'excluded', span: { start: 0, end: 3 } }] }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=choice&draft=' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.locator('#storyboard-scene-one').waitFor({ timeout: 45000 })
  assert.equal(await button('预览同步影响').count(), 0)
  await button('仅本方案选用甲').click()
  await page.getByText('本方案指向甲', { exact: true }).waitFor()
  Object.assign(source_identities[0].references[0], { certainty: '已确定', targets: ['b'] })
  await send(chapter, { source_identities }, 'PATCH')
  await page.reload()
  await button('预览同步影响').waitFor()
  const before = await send(draft + query)
  const calls = ((await send(controls)).model_names ?? []).length
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await button('预览同步影响').click()
    const dialog = page.getByRole('dialog').filter({ hasText: '人工决定冲突' })
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /直接影响.*动作一/)
    assert.match(await dialog.innerText(), /人工决定冲突.*起身/)
    await button('暂缓同步').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await send(draft + query), before)
  }
  assert.equal(((await send(controls)).model_names ?? []).length, calls)

  const text = '静候五秒。转身。站定。'
  const flow = studio + '/chapters/continuity'
  await send(studio + '/chapters', { id: 'continuity', project_id: 'canvas-project', title: '承接授权', index: 1, raw_text: text })
  const plan = randomUUID()
  const url = flow + '/storyboard-drafts/' + plan
  await send(url + query, { revision: 0, stage: 'configure', source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [
      { id: 'a', title: '静候', span: { start: 0, end: 5 } },
      { id: 'b', title: '转身', predecessor_id: 'a', span: { start: 5, end: 8 } },
      { id: 'c', title: '站定', predecessor_id: 'b', span: { start: 8, end: 11 } },
    ] }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=continuity&draft=' + plan)
  await button('生成分镜（3 场）').click()
  await button('处理待办（1）').click()
  const generated = ((await send(controls)).model_names ?? []).length
  assert.ok(generated > 0)
  await send(flow, { raw_text: '静候三秒。转身。站定。' }, 'PATCH')
  const impact = await send(url + '/sync-preview' + query)
  assert.deepEqual(impact.results, ['a'])
  assert.deepEqual(impact.waiting, ['b', 'c'])
  await send(flow, { raw_text: text }, 'PATCH')
  const restored = await send(url + '/sync-preview' + query)
  assert.deepEqual(restored.results, [])
  assert.deepEqual(restored.waiting, [])
  const retained = await send(url + query)
  assert.deepEqual(retained.waiting_scene_ids, ['b', 'c'])
  assert.deepEqual(retained.retained_scene_ids, ['a'])
  assert.equal(((await send(controls)).model_names ?? []).length, generated)
} finally {
  await cleanup()
}
