import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t25-', port: 38425, apiPort: 39425, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const region = page.getByRole('region', { name: '档案照对照' })
  const open = async (actor, action) => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(actor.name).click()
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: action, exact: true }).click()
    await region.waitFor({ timeout: 5000 })
  }
  await open(local, '更新入库副本')
  for (const row of [front, side, other, copy]) {
    const card = region.getByRole('figure').filter({ hasText: row.file_id })
    await card.getByRole('img').first().evaluate(img => img.decode())
    const caption = await card.innerText()
    assert.ok(caption.includes('#' + row.id))
    assert.ok(caption.includes(row === side ? '侧面' : '正面'))
    assert.equal(caption.includes('主图'), row.is_primary)
    assert.equal(caption.includes('视角默认'), row.is_view_default)
    if (row === other) await card.getByText('可放大原图人工核对').waitFor()
    else await card.getByText(/对端相同内容/).waitFor()
  }
  await region.getByRole('figure').filter({ hasText: side.file_id }).locator('.ant-image').click()
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('combobox', { name: '全部视角' }).selectOption('LEFT')
  assert.equal(await region.getByRole('figure').count(), 1)
  await button('返回编辑').click()
  assert.deepEqual(await snapshot(), saved)
  await page.addInitScript(() => Object.defineProperty(window.crypto, 'subtle', { value: undefined }))
  await open(imported, '从导入来源更新项目')
  await region.getByText('可放大原图人工核对').nth(1).waitFor()
  assert.equal(await region.getByText(/对端相同内容/).count(), 0)
  await button('返回编辑').click()
  await send(api + '/test/runtime-controls', { unavailable_media_key: 'files/' + third.file_id + '.png' })
  await open(imported, '从导入来源更新项目')
  await region.getByText('图片无法读取').waitFor({ timeout: 5000 })
  await button('返回编辑').click()
  await send(api + '/test/runtime-controls', { unavailable_media_key: null })
  assert.deepEqual(await snapshot(), saved)
  // 在进入核对与拉取档案照之间撤销项目访问，放行真实请求。
  const controls = api + '/test/runtime-controls'
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(imported.name).click()
  await button('更多操作').click()
  const pull = page.getByRole('menuitem', { name: '从导入来源更新项目', exact: true })
  await pull.waitFor()
  await page.route(url => url.pathname.endsWith('/actor/' + imported.id + '/images'), async route => {
    await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
    await route.continue()
  })
  await pull.click()
  await page.getByText("当前身份已改变，请重新进入工作区。", { exact: true }).waitFor()
  assert.equal(await region.count(), 0)
  assert.ok(!(await page.locator("body").innerText()).includes(third.file_id))
  assert.ok([403, 404].includes((await page.request.get(studio + '/files/' + third.file_id + '/download')).status()))
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await snapshot(), saved)
  assert.deepEqual(await send(tasks), before)
  console.log('H', local.id, library.id, imported.id, saved.actors.map(items => items.map(review)))
} finally {
  await cleanup()
}
