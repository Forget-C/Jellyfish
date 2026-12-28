import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

// 调用方完成操作并传入快照后，关闭所有原窗口，再以同一合成主体重读并核对实收未增加。
export async function reopenJourney({ pages, device, api, studio, actors, role, looks = [], tasks = [], verified }) {
  const controls = api + '/test/runtime-controls'
  const before = await storyboardRequests(pages[0], controls).send(controls)
  for (const original of pages) await original.context().close()
  assert.ok(pages.every(original => original.isClosed()))
  const page = await device({ viewport: { width: 1440, height: 900 } })
  try {
    const { send } = storyboardRequests(page, controls)
    const checkDownload = async file => {
      const original = await page.request.get(studio + '/files/' + file + '/download')
      assert.equal(original.status(), 200)
      const bytes = await original.body()
      assert.ok(bytes.length)
      if (verified?.has(file)) assert.deepEqual(bytes, verified.get(file))
    }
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
          await checkDownload(image.file_id)
        }
      }
    }
    for (const [id, file] of tasks) {
      await checkTask(id, file)
      const path = studio + '/files/' + file
      assert.ok((await send(path)).usage_count > 0)
      await checkDownload(file)
    }
    const after = await send(controls)
    assert.deepEqual(after.media_calls, before.media_calls)
    assert.deepEqual(after.calls, before.calls)
    process.stdout.write(JSON.stringify({ reopened: actors.map(([actor]) => actor.id), role: role?.id,
      looks: looks.map(look => look.id), images: after.media_calls.length, text: after.calls.length }) + '\n')
  } finally {
    await page.close()
  }
}
