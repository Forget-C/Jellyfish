import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { storyboardRequests } from './browser-runtime.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const url = process.env.CANVAS_BROWSER_DATABASE_URL
assert.match(url ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
async function start(phase) {
  const runtime = await (phase === 'before' ? old.storyRuntime : storyRuntime)({
    prefix: 's05a5-t09-', port: 25498, apiPort: 25499,
    env: { PORTRAIT_CUTOVER: phase, CHAPTER_IDENTITY_TEST: '1' },
  })
  const page = await runtime.device({})
  return { ...runtime, page, ...storyboardRequests(page, runtime.api + '/test/runtime-controls') }
}
const project_id = crypto.randomUUID()
const id = crypto.randomUUID()
const first = await start('before')
const role = first.studio + '/entities/character/' + id
const actors = first.studio + '/entities/actor'
const files = first.studio + '/files/'
const character = { id, project_id, name: '林渡', description: '旧角色' }
let actor, member, original, photoOnly
try {
  const { send, page, studio } = first
  await send(studio + '/projects', { id: project_id, name: '甲', style: '真人都市' })
  await send(studio + '/entities/character', character)
  await page.setContent('<body style="background:orange">')
  original = await page.screenshot()
  const upload = await page.request.post(files + 'upload', { multipart: {
    project_id, file: { name: 'role.png', mimeType: 'image/png', buffer: original },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const image = await send(role + '/images', { file_id, view_angle: 'FRONT' })
  const copy = await send(role + '/publish-to-library', { name: '历史演员', expected_profile_images: [{
    id: image.id, file_id, view_angle: 'FRONT', is_primary: true, is_view_default: true,
  }] })
  assert.equal((await send(role)).library_copy_id, copy.id)
  actor = actors + '/' + copy.id
  member = (await send(actor + '/images')).items[0]
  assert.notEqual(member.file_id, file_id)
  photoOnly = await send(actors + '/image-source', {
    id: crypto.randomUUID(), project_id, source_id: copy.id, name: '仅图演员',
  })
} finally { await first.cleanup() }

migratePortraitFixture()
const next = await start('resume')
try {
  const { page, send, origin, studio } = next
  const before = await send(actor)
  assert.equal(before.details_editable, false)
  const open = async () => {
    await page.goto(origin + '/assets?tab=actor')
    await page.getByRole('link', { name: '历史演员', exact: true }).click()
    await page.locator('input[value="历史演员"]').waitFor()
  }
  await open()
  const edit = page.getByRole('button', { name: /添加详情|编辑详情/ })
  const dialog = page.getByRole('dialog', { name: '为此演员添加详情？' })
  await edit.click()
  await dialog.getByRole('button', { name: /^取\s*消$/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  const preview = studio + '/generation-prompts/assets/actor/' + before.id + '/slots/' + member.id + '/render'
  const rendered = await send(preview, {})
  assert.equal(rendered.variables_snapshot.description, '')
  assert.deepEqual(await send(actor), before)
  const second = await send(studio + '/projects', { id: crypto.randomUUID(), name: '乙', style: '真人都市' })
  const copy = {
    id: crypto.randomUUID(), project_id: second.id, name: '新副本', source_id: before.id,
    expected_actor_fields: {}, expected_profile_images: [{
      id: member.id, file_id: member.file_id, view_angle: member.view_angle,
      is_primary: member.is_primary, is_view_default: member.is_view_default,
    }],
  }
  const invalid = await page.request.post(actors + '/image-source', {
    data: { ...copy, expected_actor_fields: { hair: '不可采用' } },
  })
  assert.equal(invalid.status(), 422, await invalid.text())
  await send(actors + '/image-source', copy)
  const local = actors + '/' + copy.id
  assert.equal((await send(local)).details_editable, true)
  await send(local, { hair: '独立短发', expected_settings: { hair: null } }, 'PATCH')
  const update = await page.request.post(local + '/update-library-copy', { data: {
    request_id: crypto.randomUUID(), target_id: before.id, expected_source: { hair: '独立短发' },
    expected_target: { hair: null }, values: { hair: '独立短发' },
  } })
  assert.equal(update.status(), 409, await update.text())
  assert.deepEqual(await send(actor), before)
  await edit.click()
  await dialog.getByRole('button', { name: '继续编辑' }).click()
  const age = page.getByRole('textbox', { name: '外观年龄' })
  await age.fill('三十岁')
  assert.deepEqual(await send(actor), before)
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === new URL(actor).pathname && r.request().method() === 'PATCH')
  await page.getByRole('button', { name: '保存设定' }).click()
  const response = await saved
  assert.ok(response.ok(), await response.text())
  await open()
  assert.equal(await age.inputValue(), '三十岁')
  assert.equal(await edit.count(), 0)
  await send(actor, { age_appearance: '三十一岁', expected_settings: { age_appearance: '三十岁' } }, 'PATCH')
  const reviewed = await send(preview, { references: [{ file_id: member.file_id, role: 'identity' }] })
  assert.match(reviewed.execution_prompt, /三十一岁/)
  assert.equal((await send(local)).hair, '独立短发')
  assert.equal((await send(local)).age_appearance, null)
  assert.equal((await send(role)).library_copy_id, before.id)
  const download = await page.request.get(files + member.file_id + '/download')
  const digest = bytes => createHash('sha256').update(bytes).digest('hex')
  assert.equal(digest(await download.body()), digest(original))
  await page.goto(origin + '/projects/' + project_id + '?tab=actors')
  await page.getByRole('button', { name: '仅图演员', exact: true }).click()
  await edit.waitFor()
  const photoPath = actors + '/' + photoOnly.id
  const [photo] = (await send(photoPath + '/images')).items
  const only = await send(studio + '/generation-prompts/assets/actor/' + photoOnly.id + '/slots/' + photo.id + '/render', {})
  assert.equal(only.variables_snapshot.description, '')
  assert.equal((await send(photoPath)).details_editable, false)
  assert.deepEqual(await (await page.request.get(files + photo.file_id + '/download')).body(), original)
  console.log('首次确认、独立副本通过', before.id, copy.id)
} finally { await next.cleanup() }
