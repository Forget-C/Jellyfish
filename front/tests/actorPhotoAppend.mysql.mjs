import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t26-', port: 38426, apiPort: 39426, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  async function add(color, label, actor = local) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '同名.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  const front = await add('red', '正面')
  const side = await add('red', '侧面')
  const other = await add('blue', '正面')
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const library = await send(actors + '/' + local.id + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [review(front)],
  })
  const [copy] = await rows(library)
  assert.notEqual(copy.file_id, front.file_id)
  const imported = await send(actors + '/image-source', { id: crypto.randomUUID(), project_id: project.id,
    name: '江流', source_id: library.id, expected_actor_fields: {}, expected_profile_images: [review(copy)] })
  const [third] = await rows(imported)
  const snapshot = async () => ({
    actors: await Promise.all([local, library, imported].map(rows)),
    files: await Promise.all([front, side, other, copy, third].map(row => send(studio + '/files/' + row.file_id))),
    media: (await readdir(output + '/media')).sort(),
  })
  const saved = await snapshot()
  assert.ok(saved.files.every(file => file.usage_count === 1))
  for (const [status, overrides] of [
    [422, { retained_images: null }],
    [422, { append_images: [{ ...review(side), copy_primary: true }] }],
    [409, { append_images: [review(side), review(side)] }],
    [409, { retained_images: [] }],
    [409, { append_images: [review(third)] }],
  ]) {
    const invalid = await page.request.post(actors + '/' + local.id + '/update-library-copy', { data: {
      request_id: crypto.randomUUID(), target_id: library.id, expected_source: {}, expected_target: {}, values: {},
      append_images: [review(side)], retained_images: [review(copy)], ...overrides,
    } })
    assert.equal(invalid.status(), status, await invalid.text())
  }
  assert.deepEqual(await snapshot(), saved)
  const region = page.getByRole('region', { name: '档案照对照' })
  const open = async (actor, action) => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(actor.name).click()
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: action, exact: true }).click()
    await region.waitFor({ timeout: 5000 })
  }
  const push = '更新入库副本'
  const pull = '从导入来源更新项目'
  async function preview(actor, action, source, retained) {
    await open(actor, action)
    for (const row of source) await region.getByRole('figure').filter({ hasText: row.file_id }).getByRole('checkbox', { name: '追加档案照 #' + row.id, exact: true }).check({ timeout: 5000 })
    await button('预览更新').click()
    await page.getByText('追加档案照 · ' + source.length, { exact: true }).waitFor()
    for (const row of retained) await page.getByText('保留档案照 · #' + row.id, { exact: true }).waitFor()
  }
  async function confirm(ok = true) {
    const wait = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await button('确认更新').click()
    const response = await wait
    assert.equal(response.ok(), ok, await response.text())
    if (ok) await send(response.url(), response.request().postDataJSON())
  }
  async function verify(actor, retained, selected) {
    const current = await rows(actor)
    assert.equal(current.length, retained.length + selected.length)
    for (const row of retained) assert.deepEqual(current.find(item => item.id === row.id), row)
    const added = current.filter(row => !retained.some(item => item.id === row.id))
    for (const row of added) {
      const original = selected.find(item => item.view_angle === row.view_angle)
      assert.notEqual(original.file_id, row.file_id)
      const file = await send(studio + '/files/' + row.file_id)
      assert.equal(file.usage_count, 1)
      assert.ok(file.asset_locations.some(loc => loc.asset_id === actor.id && loc.image_id === row.id))
      assert.equal(file.asset_locations[0].project_id, actor.project_id ?? null)
      assert.equal((await page.request.delete(studio + '/files/' + row.file_id +
        (actor.project_id ? '?project_id=' + actor.project_id : ''))).status(), 409)
      const download = async id => {
        const result = await page.request.get(studio + '/files/' + id + '/download')
        assert.ok(result.ok())
        return result.body()
      }
      assert.deepEqual(await download(original.file_id), await download(row.file_id))
      assert.equal(row.is_view_default, !retained.some(item => item.view_angle === row.view_angle))
      assert.equal(row.is_primary, !retained.length)
    }
    console.log(actor.id, current.map(review))
    return added
  }
  await preview(local, push, [side, other], [copy])
  await page.getByText('自动补缺 · 侧面 · 视角默认 · #' + side.id, { exact: true }).waitFor({ timeout: 5000 })
  await button('取消预览').click()
  assert.deepEqual(await snapshot(), saved)
  await button('预览更新').click()
  await send(api + '/test/runtime-controls', { unavailable_media_key: 'files/' + other.file_id + '.png' })
  await confirm(false)
  await send(api + '/test/runtime-controls', { unavailable_media_key: null })
  assert.deepEqual(await snapshot(), saved)
  await preview(local, push, [side, other], [copy])
  await confirm()
  const added = await verify(library, [copy], [side, other])
  assert.deepEqual(await rows(local), saved.actors[0])
  const left = added.find(row => row.view_angle === 'LEFT')
  await preview(imported, pull, [left], [third])
  await confirm()
  const [newSide] = await verify(imported, [third], [left])
  const remove = async (actor, row) => {
    const url = images(actor) + '/' + row.id
    assert.equal((await page.request.delete(url)).status(), 409)
    const result = await page.request.delete(url + '?review=' + (await send(url + '/removal')).review)
    assert.ok(result.ok(), await result.text())
  }
  const complete = await rows(imported)
  const frontBlue = added.find(row => row.view_angle === 'FRONT')
  await preview(imported, pull, [frontBlue], complete)
  await confirm()
  const [extra] = await verify(imported, complete, [frontBlue])
  await remove(library, left)
  assert.deepEqual((await rows(imported)).find(row => row.id === newSide.id), newSide)
  await remove(imported, extra)
  await remove(imported, newSide)
  await remove(imported, third)
  await preview(imported, pull, [frontBlue, copy], [])
  await page.getByText('自动补缺 · 主图 · #' + copy.id, { exact: true }).waitFor({ timeout: 4000 })
  await page.getByText('自动补缺 · 正面 · 视角默认 · #' + copy.id, { exact: true }).waitFor()
  await preview(imported, pull, [copy], [])
  await page.getByText('自动补缺 · 主图 · #' + copy.id, { exact: true }).waitFor({ timeout: 5000 })
  await confirm()
  await verify(imported, [], [copy])
  // 只追加照片时仍需核对自动补缺，回执到达前另一次编辑可能改变目标。
  await remove(imported, (await rows(imported))[0])
  await preview(imported, pull, [frontBlue, copy], [])
  await page.route('**/update-library-copy', async route => {
    const result = await route.fetch()
    assert.ok(result.ok())
    const [first, second] = (await rows(imported)).sort((a, b) => a.id - b.id)
    assert.ok(first.is_primary && first.is_view_default)
    assert.deepEqual(await (await page.request.get(studio + '/files/' + first.file_id + '/download')).body(),
      await (await page.request.get(studio + '/files/' + copy.file_id + '/download')).body())
    await send(images(imported) + '/' + second.id, {
      is_primary: true, expected_choice: { file_id: second.file_id, view_angle: 'FRONT', primary: first.id },
    }, 'PATCH')
    await route.fulfill({ response: result })
  }, { times: 1 })
  await confirm()
  await page.getByText('更新已提交，请重新核对当前资料').waitFor({ timeout: 5000 })
  // 首次回执尚在途中，另一个客户端移除追加成员并用同一文件、同一视角重新入档。
  for (const row of await rows(imported)) await remove(imported, row)
  await preview(imported, pull, [copy], [])
  await page.route('**/update-library-copy', async route => {
    const result = await route.fetch()
    assert.ok(result.ok())
    const [original] = await rows(imported)
    await remove(imported, original)
    const replacement = await send(images(imported), { file_id: original.file_id, view_angle: 'FRONT' })
    assert.notEqual(original.id, replacement.id)
    assert.ok(replacement.is_primary && replacement.is_view_default)
    console.log('replacement', original.id, replacement.id)
    await route.fulfill({ response: result })
  }, { times: 1 })
  await confirm()
  await page.getByText('更新已提交，请重新核对当前资料').waitFor({ timeout: 5000 })
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
