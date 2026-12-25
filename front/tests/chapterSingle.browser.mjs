import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-single-', port: 35601, apiPort: 38601,
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_EMPTY_PROJECT: '1' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  for (const path of ['/chapters', '/entities/character']) {
    assert.deepEqual((await send(studio + path + '?project_id=canvas-project')).items, [])
  }
} finally {
  await cleanup()
}
