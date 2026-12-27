import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

// 同一合成主体，全新浏览器上下文，逐项重读公开资源，不继承本机稿。
export async function reopenJourney({ device, api, studio, actors, role, looks = [], tasks = [] }) {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  try {
    const { send } = storyboardRequests(page, api + '/test/runtime-controls')
    const checkTask = async (id, file) => {
      const result = await send(api + '/api/v1/film/tasks/' + id + '/result')
      assert.equal(result.outputs[0].file_id, file)
    }
    for (const [actor, photos] of actors) {
      const path = studio + '/entities/actor/' + actor.id
      assert.equal((await send(path)).project_id, actor.project_id)
      const rows = (await send(path + '/images')).items.filter(row => row.file_id)
      assert.deepEqual(rows, photos)
    }
    if (role) {
      const path = studio + '/entities/character/' + role.id
      assert.equal((await send(path)).default_actor_id, role.default_actor_id)
      const saved = await send(path + '/looks?include_pending=true')
      for (const look of looks) {
        assert.deepEqual(saved.find(row => row.id === look.id).images, look.images)
        for (const job of look.tasks ?? []) {
          if (job.archived_file_id) await checkTask(job.task_id, job.archived_file_id)
        }
        for (const image of look.images) {
          const file = studio + '/files/' + image.file_id
          const detail = await send(file)
          assert.ok(detail.asset_locations.some(row => row.look_id === look.id && row.look_image_id === image.id))
          const original = await page.request.get(file + '/download')
          assert.equal(original.status(), 200)
          assert.ok((await original.body()).length)
        }
      }
    }
    for (const [id, file] of tasks) {
      await checkTask(id, file)
      const path = studio + '/files/' + file
      assert.ok((await send(path)).usage_count > 0)
      assert.equal((await page.request.get(path + '/download')).status(), 200)
    }
  } finally {
    await page.close()
  }
}
