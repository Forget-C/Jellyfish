import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 独立正控库。让真实 Worker 发起提交，受控提供方在生成前拒绝。
const { api, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's09a-control-', port: 37179, apiPort: 38179,
  env: { CANVAS_TEST_CONTEXT: '0', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(await device(), controls)
  const base = studio + '/generation-canvases'
  const plan = await send(base, { name: '独立正控' })
  const path = base + '/' + plan.id
  plan.document.cards = [{ id: 'probe', type: 'model.video', model_id: 'story-video-model',
    config: { ratio: '16:9', seconds: 5 }, prompt: { segments: [{ id: 'text', kind: 'text', text: '独立正控' }] } }]
  await send(path, { request_id: 'probe', expected_revision: plan.revision, document: plan.document }, 'PUT')
  const { preview_token } = await send(path + '/precheck', { card_id: 'probe' })
  await send(controls, { media_fail_next: true })
  await send(path + '/runs', { request_id: 'control', preview_token })
  let result
  for (let i = 0; i < 80; i++) {
    result = await send(controls)
    if (result.media_calls.length) break
    await delay(100)
  }
  assert.equal(result.media_calls[0].body.prompt, '独立正控')
  assert.match(result.media_calls[0].path, /text2video$/)
  assert.deepEqual(result.video_posts, [result.media_calls[0].path])
  console.log(result.video_posts)
} finally {
  await cleanup()
}
