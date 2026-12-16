import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-production-timing-', port: 5855, apiPort: 9855,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const query = '?project_id=canvas-project'
  const first = '甲组。她提灯向前走，第7秒站定。'
  const second = '镜头缓推，她停顿后说：“到了。”雨声不停。'
  const raw_text = first + second
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw_text))).toString('hex')
  await send(studio + '/chapters', { id: 'door', project_id: 'canvas-project', title: '到达', index: 1, raw_text })
  const model_id = 'story-video-model'
  await send(api + '/api/v1/llm/models/' + model_id, { capability_profile: { video_modes: {
    text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [6, 7, 10] } },
  } } }, 'PATCH')
  const state = { position: '门前', facing: '正前', held_objects: '灯', motion: '站定，缓推开始', sound: '雨声' }
  const config = { mode: 'text_to_video', resolution: '720p', ratio: '16:9' }
  const segments = [
    { id: 'walk', excerpt: first, seconds: 7, end_state: state, ...config },
    { id: 'talk', excerpt: second, seconds: 6, start_state: state, cut_reason: '站定后停顿', ...config },
  ]
  const press = name => page.getByRole('button', { name, exact: true }).click()
  async function generate(exact, separate = false, note) {
    const id = crypto.randomUUID()
    const path = studio + '/chapters/door/storyboard-drafts/' + id
    const draft = await send(path + query, { revision: 0, stage: 'configure', source_version,
      scenes: [{ id: 'door', title: '门边', span: { start: 0, end: raw_text.length } }] }, 'PUT')
    await send(path + '/context' + query, { revision: draft.revision, scene_id: 'door', model_id,
      note: note ?? (separate ? '第1镜严格6秒。' : exact ? `全镜严格${exact}秒，不得延长。` : '') }, 'PUT')
    const intro = separate ? [{ id: 'intro', excerpt: '甲组。', estimated_seconds: 6 }] : []
    const start = separate ? 3 : 0
    await send(controls, { group_shots: { [raw_text]: [...intro, { id: 'arrival', excerpt: raw_text.slice(start), estimated_seconds: exact || 12,
      estimated_duration: { state: 'proposal', text: `${exact || 12} 秒` } }] },
      group_production: [{ id: 'arrival', segments: [{ ...segments[0], excerpt: first.slice(start) }, segments[1]], extension_reason: '站定后需留出停顿再说“到了。”' }] })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=door&draft=' + id)
    await press('生成分镜（1 场）')
    return path + query
  }
  await send(controls, { hold_production: true, storyboard_review_release: 0 })
  const endpoint = await generate()
  await page.getByText('规划制作片段', { exact: true }).first().waitFor({ timeout: 8000 })
  const record = page.getByRole('region', { name: '本场处理记录' })
  assert.equal(await record.isVisible(), false)
  await page.getByText('处理记录', { exact: true }).click({ timeout: 4000 })
  await record.getByText('规划制作片段', { exact: true }).waitFor()
  await send(controls, { hold_production: false })
  await record.getByText('最终检查', { exact: true }).waitFor({ timeout: 8000 })
  await send(controls, { storyboard_review_release: 100 })
  await page.getByText('1 镜 · 预计 13 秒 · 2 个制作片段', { exact: true }).waitFor().catch(async error => {
    console.log(await page.locator('body').innerText())
    throw error
  })
  await record.getByText('已生成 1 镜 · 2 个制作片段', { exact: true }).waitFor({ timeout: 3000 })
  await record.getByText('核对镜头后可创建画布', { exact: true }).waitFor()
  assert.doesNotMatch(await record.innerText(), /assembling_storyboard|%/)
  const result = await send(endpoint)
  assert.deepEqual(result.runs[0].shot_timings, [{ estimated_seconds: 13, segment_seconds: [7, 6] }])
  await press('创建画布')
  await page.waitForURL('**/canvases/' + result.canvas_id)
  const { document } = await send(studio + '/generation-canvases/' + result.canvas_id + query)
  assert.equal(document.storyboard.shots.length, 1)
  const [shot] = document.storyboard.shots
  const [delivered] = document.fixed_source.delivery.scenes[0].shots
  assert.equal(delivered.original, null)
  assert.equal(delivered.card_id, shot.card_id)
  assert.deepEqual(delivered.segments, shot.segments)
  assert.deepEqual(shot.segments[0].end_state, state)
  assert.deepEqual(shot.segments[1].start_state, state)
  for (const [index, piece] of shot.segments.entries()) {
    assert.equal(document.storyboard.origins[piece.model_card_id].sources[0].excerpt, segments[index].excerpt)
    assert.equal(piece.seconds, segments[index].seconds)
    assert.equal(piece.mode, config.mode)
    assert.equal(piece.resolution, config.resolution)
  }
  const fixed = await generate(13)
  await page.getByText('1 镜 · 预计 13 秒 · 2 个制作片段', { exact: true }).waitFor()
  assert.deepEqual((await send(fixed)).runs[0].shot_timings, [{ estimated_seconds: 13, segment_seconds: [7, 6] }])
  const independent = await generate(undefined, true)
  await page.getByText('2 镜 · 预计 19 秒 · 3 个制作片段', { exact: true }).waitFor({ timeout: 6000 })
  assert.deepEqual((await send(independent)).runs[0].shot_timings, [
    { estimated_seconds: 6, segment_seconds: [6] }, { estimated_seconds: 13, segment_seconds: [7, 6] },
  ])
  await send(api + '/api/v1/llm/models', { id: 'alternate-vidu', name: 'viduq2-pro', category: 'video',
    provider_id: 'story-video-provider', capability_profile: { video_modes: {
      text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [9] } },
    } } })
  const switched = await generate(9)
  await page.getByRole('button', { name: '改用 viduq2-pro 并复查' }).waitFor({ timeout: 6500 }).catch(async error => {
    console.log((await send(switched)).runs[0], await page.locator('body').innerText())
    throw error
  })
  await press('改用 viduq2-pro 并复查')
  await page.getByText('1 镜 · 预计 9 秒 · 1 个制作片段', { exact: true }).waitFor()
  assert.equal((await send(switched)).contexts.door.model_id, 'alternate-vidu')
  const authorized = await generate(12, false, '第1镜固定 12s')
  await page.getByRole('button', { name: '镜头 1 调整为 13 秒' }).waitFor({ timeout: 6500 })
  assert.equal(await page.getByRole('button', { name: '改用 viduq2-pro 并复查' }).count(), 0)
  await press('镜头 1 调整为 13 秒')
  await press('取消调整')
  assert.equal((await send(authorized)).runs[0].review_status, 'blocked')
  await press('镜头 1 调整为 13 秒')
  await press('确认调整时长并复查')
  await page.getByText('1 镜 · 预计 13 秒 · 2 个制作片段', { exact: true }).waitFor()
  assert.equal((await send(authorized)).runs[0].review_status, 'passed')
  const blocked = await generate(12)
  await page.getByText(/分段未保留镜头预计总时长/).first().waitFor()
  const [run] = (await send(blocked)).runs
  assert.equal(run.review_status, 'blocked')
  assert.equal(await page.getByRole('button', { name: '确认本场警告' }).count(), 0)
  const review = blocked.split('?')[0] + '/tasks/' + run.task_id + '/review' + query + '&candidate=' + run.candidate_revision
  assert.equal((await page.request.post(review, { headers: headers() })).status(), 409)
  assert.deepEqual(run.shots, [raw_text])
  assert.deepEqual(run.shot_timings, [{ estimated_seconds: 12, segment_seconds: [] }])
  await page.getByRole('button', { name: '仅完成分镜设计', exact: true }).waitFor({ timeout: 3000 })
  await press('仅完成分镜设计')
  await page.getByRole('button', { name: '创建画布', exact: true }).waitFor()
  const design = await send(blocked)
  assert.equal(design.runs[0].review_status, 'passed')
  assert.deepEqual(design.runs[0].shots, [raw_text])
  assert.deepEqual(design.runs[0].shot_timings, [{ estimated_seconds: 12, segment_seconds: [] }])
  assert.equal(design.contexts.door.model_id ?? null, null)
  await press('创建画布')
  await page.waitForURL('**/canvases/' + design.canvas_id)
  const saved = await send(studio + '/generation-canvases/' + design.canvas_id + query)
  assert.equal(saved.document.storyboard.shots.length, 1)
  assert.ok(!saved.document.cards.some(card => card.type === 'model.video'))
  assert.deepEqual((await send(controls)).media_calls, [])
} finally {
  await cleanup()
}
