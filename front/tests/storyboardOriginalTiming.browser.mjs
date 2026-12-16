import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-original-timing-', port: 5857, apiPort: 9857,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const query = '?project_id=canvas-project'
  const first = '甲组。第1镜 13 秒，她提灯向前走，第7秒站定。'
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
  async function generate(walkSeconds) {
    const segments = [
      { id: 'walk', excerpt: first.slice(3), seconds: walkSeconds, end_state: state, ...config },
      { id: 'talk', excerpt: second, seconds: 13 - walkSeconds, start_state: state, cut_reason: '站定后停顿', ...config },
    ]
    const press = name => page.getByRole('button', { name, exact: true }).click()
    const id = crypto.randomUUID()
    const path = studio + '/chapters/door/storyboard-drafts/' + id
    const draft = await send(path + query, { revision: 0, stage: 'configure', source_version,
      scenes: [{ id: 'door', title: '门边', shooting_strategy: 'original', span: { start: 0, end: raw_text.length } }] }, 'PUT')
    await send(path + '/context' + query, { revision: draft.revision, scene_id: 'door', model_id,
      note: '' }, 'PUT')
    await send(controls, { group_shots: { [raw_text]: [{ id: 'arrival', excerpt: raw_text.slice(3), estimated_seconds: 10,
      estimated_duration: { state: 'proposal', text: '10 秒' } }] },
      group_production: [{ id: 'arrival', segments }] })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=door&draft=' + id)
    await press('生成分镜（1 场）')
    return path + query
  }
  const accepted = await generate(7)
  const timing = page.getByText('1 镜 · 预计 13 秒 · 2 个制作片段', { exact: true })
  await timing.waitFor({ timeout: 10000 })
  await page.reload()
  await timing.waitFor()
  const [retained] = (await send(accepted)).runs
  assert.deepEqual(retained.shots, [raw_text.slice(3)])
  assert.deepEqual(retained.shot_timings, [{ estimated_seconds: 13, segment_seconds: [7, 6] }])

  const refused = await generate(6)
  await page.getByText(/自然接点为第 7 秒/).first().waitFor({ timeout: 10000 })
  const [blocked] = (await send(refused)).runs
  assert.equal(blocked.review_status, 'blocked')
  assert.deepEqual(blocked.shots, [raw_text.slice(3)])
  assert.deepEqual(blocked.shot_timings, [{ estimated_seconds: 13, segment_seconds: [] }])
  // 用独立合成原稿核对五场的原镜号、动作、对白和场间切点。
  const originals = [4, 2, 3, 3, 3].map((count, scene) => Array.from({ length: count }, (_, shot) =>
    `镜 1-0${scene + 1}-0${shot + 1} 时长 7 秒。她走到第${scene + 1}排说：“第${shot + 1}盏灯。”`))
  const parts = originals.map(lines => '甲组。' + lines.join('\n'))
  const script = parts.join('')
  await send(studio + '/chapters', { id: 'lights', project_id: 'canvas-project', title: '数灯', index: 2, raw_text: script })
  const key = crypto.randomUUID()
  const endpoint = studio + '/chapters/lights/storyboard-drafts/' + key + query
  let end = 0
  const scenes = parts.map((part, i) => {
    const start = end
    end += part.length
    return { id: 'row' + i, title: '第' + (i + 1) + '排', shooting_strategy: 'original', span: { start, end } }
  })
  await send(endpoint, { revision: 0, stage: 'configure', scenes,
    source_version: Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(script))).toString('hex') }, 'PUT')
  await send(controls, { group_shots: Object.fromEntries(parts.map((part, i) =>
    [part, originals[i].map((excerpt, n) => ({ id: 'lamp' + n, excerpt, estimated_seconds: 7 }))])) })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=lights&draft=' + key)
  await page.getByRole('button', { name: '生成分镜（5 场）', exact: true }).click({ timeout: 5000 })
  for (let i = 0; i < 80; i++) {
    if ((await send(endpoint)).runs.filter(run => run.review_status === 'passed').length === 5) break
    await page.waitForTimeout(200)
  }
  await page.reload()
  const { runs } = await send(endpoint)
  assert.deepEqual(scenes.map(scene => runs.find(run => run.scene_id === scene.id)?.shots), originals)
} finally {
  await cleanup()
}
