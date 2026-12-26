import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t27-', port: 38427, apiPort: 39427, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const other = await add('red', '正面')
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const library = await send(actors + '/' + local.id + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [review(front)],
  })
  const [copy] = await rows(library)
  assert.notEqual(copy.file_id, front.file_id)
  const snapshot = async () => ({
    source: await rows(library),
    target: (await rows(local)).map(review),
    text: await Promise.all([local, library].map(async actor => {
      const { name, tags, supplementary_info, style } = await send(actors + '/' + actor.id)
      return { name, tags, supplementary_info, style }
    })),
    files: await Promise.all([front, side, other, copy].map(async row => {
      const url = studio + '/files/' + row.file_id
      const response = await page.request.get(url + '/download')
      assert.ok(response.ok())
      return [await response.body(), (await send(url)).usage_count]
    })),
    media: (await readdir(output + '/media')).sort(),
  })
  const saved = await snapshot()
  const region = page.getByRole('region', { name: '档案照对照' })
  const open = async () => {
    await reopen(local)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '从入库副本更新项目', exact: true }).click({ timeout: 5000 })
    await region.waitFor({ timeout: 5000 })
  }
  const choice = label => region.getByRole('checkbox', { name: label + ' #' + other.id, exact: true })
  const endpoint = actors + '/' + library.id + '/update-library-copy'
  let writes = 0
  page.on('request', r => { if (r.url().endsWith('/update-library-copy')) writes++ })
  for (const [label, key] of [['设为主图', 'is_primary'], ['设为视角默认', 'is_view_default']]) {
    await open()
    await choice(label).check({ timeout: 5000 })
    await button('预览更新').click()
    await page.getByText('正面 · ' + label + ' · #' + front.id + ' → #' + other.id, { exact: true }).waitFor({ timeout: 5000 })
    await button('取消预览').click()
    await choice(label).uncheck()
    if (await button('预览更新').isVisible()) {
      await button('预览更新').click()
      await page.getByText('没有选中变化', { exact: true }).waitFor({ timeout: 5000 })
    }
    assert.equal(await button('确认更新').count(), 0)
    assert.deepEqual(await snapshot(), saved)
    await choice(label).check()
    await button('预览更新').click()
    const wait = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await button('确认更新').click()
    const result = await wait
    assert.ok(result.ok(), await result.text())
    saved.target.find(row => row.id === front.id)[key] = false
    saved.target.find(row => row.id === other.id)[key] = true
    assert.deepEqual(await snapshot(), saved)
  }
  assert.equal(writes, 2)
  const change = { position: 'view_default', previous_id: other.id, id: front.id, file_id: front.file_id, view_angle: 'FRONT' }
  async function reject(display_choices, status) {
    const response = await page.request.post(endpoint, { data: {
      request_id: crypto.randomUUID(), target_id: local.id, expected_target: {}, expected_source: {}, values: {},
      display_choices,
    } })
    assert.equal(response.status(), status, await response.text())
  }
  for (const override of [{ id: copy.id, file_id: copy.file_id }, { id: side.id, file_id: side.file_id },
    { id: other.id, file_id: other.file_id }, { previous_id: front.id }, { id: 999999 }]) {
    await reject([{ ...change, ...override }], 409)
  }
  await reject([change, change], 422)
  await reject([{ ...change, view_angle: 'UNKNOWN' }], 422)
  await send(api + '/test/runtime-controls', { unavailable_media_key: 'files/' + front.file_id + '.png' })
  await reject([change], 409)
  await send(api + '/test/runtime-controls', { unavailable_media_key: null })
  assert.deepEqual(await snapshot(), saved)
  // 丢回执后的原样重放不会再次执行。另一位编辑已经把主图改回，不能再报当前已更新。
  await open()
  await region.getByRole('checkbox', { name: '设为主图 #' + front.id, exact: true }).check()
  await button('预览更新').click()
  await page.route('**/update-library-copy', async route => {
    const accepted = await route.fetch()
    assert.ok(accepted.ok(), await accepted.text())
    await route.abort('connectionreset')
  }, { times: 1 })
  await button('确认更新').click()
  await button('重试更新').waitFor()
  await send(images(local) + '/' + other.id, {
    is_primary: true, expected_choice: { file_id: other.file_id, view_angle: 'FRONT', primary: front.id },
  }, 'PATCH')
  const reread = page.waitForResponse(response => response.url().includes('/' + local.id + '/images?'))
  await button('重试更新').click()
  await page.getByText('更新已提交，请重新核对当前资料').waitFor({ timeout: 5000 })
  assert.ok((await reread).ok())
  assert.deepEqual(await snapshot(), saved)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
