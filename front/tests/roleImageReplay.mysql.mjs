// 将 6c772c412 导出至 PORTRAIT_OLD_TREE，沿用票 37 的同库重启夹具。旧树只在切换前启动。
import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
const start = async phase => {
  const runtime = await (phase === 'before' ? old.storyRuntime : storyRuntime)({
    prefix: 's05a1_t36-', port: 28136, apiPort: 29136,
    env: { PORTRAIT_CUTOVER: phase, CHAPTER_IDENTITY_TEST: '1' },
  })
  const page = await runtime.device({})
  return { ...runtime, page, ...storyboardRequests(page) }
}
const first = await start('before')
const project_id = crypto.randomUUID()
const entities = first.studio + '/entities/'
const roles = entities + 'character'
const source_id = crypto.randomUUID()
const library = entities + 'actor/' + source_id
const data = { id: crypto.randomUUID(), project_id, source_id, name: '历史导入' }
const role = roles + '/' + data.id
const submit = runtime => runtime.page.request.post(roles + '/image-source', { data })
const read = async runtime => {
  const images = await runtime.send(role + '/images')
  const file = runtime.studio + '/files/' + images.items[0].file_id
  return [await runtime.send(role), images, await runtime.send(file),
    await (await runtime.page.request.get(file + '/download')).body(), await runtime.send(library + '/images')]
}
let original
try {
  await first.send(first.studio + '/projects', { id: project_id, name: '历史项目', style: '真人都市' })
  await first.send(entities + 'actor', { id: source_id, name: '历史演员' })
  await first.page.setContent('<body style="background:orange">历史演员</body>')
  const buffer = await first.page.screenshot()
  const uploaded = await first.page.request.post(first.studio + '/files/upload', { multipart: {
    file: { name: 'original.png', mimeType: 'image/png', buffer },
  } })
  const file_id = (await uploaded.json()).data.id
  await first.send(library + '/images', { file_id, view_angle: 'FRONT' })
  const created = await submit(first)
  assert.equal(created.status(), 201, await created.text())
  original = await read(first)
  assert.notEqual(original[1].items[0].file_id, file_id)
  assert.deepEqual(original[3], buffer)
} finally { await first.cleanup() }

migratePortraitFixture()
const next = await start('resume')
try {
  const replay = await submit(next)
  assert.equal(replay.status(), 409, await replay.text())
  assert.match(await replay.text(), /演员档案照/)
  assert.deepEqual(await read(next), original)
  await next.page.goto(next.origin + '/projects/' + project_id + '?tab=roles')
  await next.page.getByRole('button', { name: data.name, exact: true }).click()
  await next.page.locator('input[value="历史导入"]').waitFor()
  assert.deepEqual(await read(next), original)
  // 将已删除历史对象作为重试对照，旧请求号不能复建。
  const { review } = await next.send(role + '/removal')
  const removed = await next.page.request.delete(role + '?review=' + review)
  assert.equal(removed.status(), 200, await removed.text())
  assert.equal((await submit(next)).status(), 409)
  assert.equal((await next.page.request.get(role)).status(), 404)
  assert.deepEqual(await next.send(library + '/images'), original[4])
  const file = next.studio + '/files/' + original[1].items[0].file_id
  assert.deepEqual(await (await next.page.request.get(file + '/download')).body(), original[3])
} finally { await next.cleanup() }
