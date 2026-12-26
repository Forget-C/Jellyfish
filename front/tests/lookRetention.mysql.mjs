import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a4-t22-', port: 25222, apiPort: 25223,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const a = await create('actor', '江涛')
  const b = await create('actor', '张晨')
  const role = entities + 'character/' + (await create('character', '林渡')).id
  await assignActor(send, role, a.id)
  const looks = role + '/looks'
  const file = { name: '江涛.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const stage = async () => {
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const member = async actor => ({ upload_id: await stage(), view_angle: 'FRONT', actual_actor_id: actor?.id })
  const work = await send(looks + '/confirm-uploads', {
    name: '工装', request_id: crypto.randomUUID(),
    images: [await member(a), await member(a), await member(b), await member()],
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    const differences = page.waitForResponse(r => r.url().endsWith('/casting-differences'))
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
    return (await (await differences).json()).data
  }
  await assignActor(send, role, b.id)
  const keep = button('保留此图用于当前选角')
  const remake = button('按新人重制')
  assert.equal((await open()).length, 2)
  await keep.first().waitFor({ timeout: 5000 })
  assert.equal(await keep.count(), 2)
  assert.equal(await remake.count(), 2)
  await remake.first().click()
  assert.equal(await page.getByLabel('新套名称').inputValue(), '工装 · 张晨')
  await open()
  const receipt = page.waitForResponse(r => r.url().endsWith('/retain'))
  await keep.first().click()
  const chosen = (await (await receipt).json()).data
  assert.equal(chosen.actor_id, b.id)
  assert.ok(chosen.retained)
  const retained = page.getByText('已保留此图', { exact: true })
  await retained.waitFor()
  const rows = await open()
  await retained.waitFor()
  assert.deepEqual(rows.filter(row => row.retained), [chosen])
  assert.equal(await keep.count(), 1)
  const read = async () => (await send(looks)).find(item => item.id === work.id).images
  assert.deepEqual(await read(), work.images)
  assert.equal((await send(role)).default_actor_id, b.id)
  const path = looks + '/' + work.id
  const added = await send(path + '/uploads', { images: [await member(a)] })
  const fresh = added.images.find(row => !work.images.some(item => item.id === row.id))
  const after = await open()
  await retained.waitFor()
  assert.equal(after.find(row => row.image_id === fresh.id).retained, false)
  assert.equal(await keep.count(), 2)
  const c = await create('actor', '周明')
  await assignActor(send, role, c.id)
  await assert.rejects(send(path + '/images/' + fresh.id + '/retain', { actor_id: b.id }, 'PUT'), /409/)
  const recast = await open()
  await keep.first().waitFor()
  assert.equal(await keep.count(), 4)
  assert.ok(recast.every(row => row.actor_id === c.id && !row.retained))
  await assignActor(send, role, null)
  assert.deepEqual(await open(), [])
  await page.getByText('实际演员未记录', { exact: true }).waitFor()
  assert.equal(await keep.count(), 0)
  assert.equal(await remake.count(), 0)
  assert.equal(await retained.count(), 0)
  assert.deepEqual(await read(), added.images)
  const original = work.images.find(image => image.id === chosen.image_id)
  assert.equal(original.actual_actor.id, a.id)
  assert.ok((await (await page.request.get(studio + '/files/' + original.file_id + '/download')).body()).equals(file.buffer))
  console.log({ work: work.id, chosen, original: original.file_id, fresh: fresh.id, recast })
} finally {
  await cleanup()
}
