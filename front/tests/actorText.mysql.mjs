import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t01-', port: 28201, apiPort: 29201, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '演员项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const data = { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '短发' }
  const actor = await send(actors, data)
  const path = actors + '/' + actor.id
  const invalid = { description: '不可直接写派生描述' }
  const patch = await page.request.patch(path, { data: invalid })
  const post = await page.request.post(actors, { data: { ...data, id: crypto.randomUUID(), name: '无效', ...invalid } })
  assert.deepEqual([patch.status(), post.status()], [422, 422])
  assert.equal((await send(path)).hair, data.hair)
  assert.equal((await send(actors + '?project_id=' + project.id)).items.length, 1)
} finally {
  await cleanup()
}
