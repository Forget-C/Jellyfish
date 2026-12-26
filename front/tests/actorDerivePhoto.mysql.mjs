import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t10-', port: 38410, apiPort: 39410, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  let privatePhoto
  for (const project_id of [project.id, null]) {
    const name = '江涛'
    const local = await send(actors, { id: crypto.randomUUID(), name, project_id, hair: '黑发' })
    const images = actor => actors + '/' + actor.id + '/images'
    const rows = async actor => {
      const { items } = await send(images(actor))
      for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
      return items.filter(item => item.file_id)
    }
    const reopen = async ({ project_id }) => {
      await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
      await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
      await page.locator(`input[value="${name}"]`).waitFor()
    }
    const button = name => page.getByRole('button', { name, exact: true })
    const tasks = api + '/api/v1/film/tasks'
    const before = await send(tasks)
    const originals = new Map()
    async function add(color, label, actor = local) {
      await reopen(actor)
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const chooser = page.waitForEvent('filechooser')
      await button('上传档案照').click()
      await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
      if (label) await page.getByText(label, { exact: true }).last().click()
      const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
      await button('确认加入档案').click()
      const response = await confirmed
      assert.ok(response.ok(), await response.text())
      const { data } = await response.json()
      originals.set(data.file_id, buffer)
      console.log(color, data.id, data.file_id, data.view_angle)
      return data
    }
    const front = await add('red', '正面')
    const other = await add('green', '正面')
    const side = await add('blue', '侧面')
    const file = studio + '/files/' + other.file_id
    const initial = await rows(local)
    if (project_id) {
      const url = actors + '/' + local.id
      const published = await send(url + '/publish-to-library', {
        name: '原演员入库', expected_actor_fields: { hair: '黑发' }, expected_profile_images: [],
      })
      assert.equal((await send(url)).library_copy_id, published.id)
    }
    const usage = await send(file)
    assert.equal(usage.usage_count, 1)
    const start = async () => {
      await reopen(local)
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: '衍生演员' }).click()
      await page.getByRole('checkbox', { name: '复制档案照 ' + side.id, exact: true }).uncheck({ timeout: 4000 })
    }
    const form = page.getByRole('dialog', { name: '衍生演员', exact: true })
    await start()
    await form.getByRole('button', { name: '返回' }).click()
    await button('继续编辑').click({ timeout: 3000 })
    await button('继续编辑').waitFor({ state: 'hidden' })
    await form.getByRole('button', { name: '返回' }).press('Escape')
    await button('继续编辑').click()
    await button('继续编辑').waitFor({ state: 'hidden' })
    assert.equal(await form.getByRole('checkbox', { name: '复制档案照 ' + side.id }).isChecked(), false)
    await page.mouse.click(40, 300)
    await button('放弃修改并离开').click()
    await form.waitFor({ state: 'hidden' })
    assert.deepEqual(await send(file), usage)
    await start()
    await form.getByRole('textbox', { name: '名称', exact: true }).fill('江海')
    await form.getByRole('textbox', { name: '发型发色', exact: true }).fill('白发')
    await form.getByRole('radio', { name: '副本主图 ' + other.id, exact: true }).check()
    await form.getByRole('radio', { name: '副本视角默认 ' + other.id, exact: true }).check()
    const response = page.waitForResponse(r => r.url().endsWith('/derive') && r.request().method() === 'POST')
    await form.getByRole('button', { name: '确认衍生' }).click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    const copy = (await result.json()).data
    assert.equal(copy.hair, '白发')
    assert.equal(copy.derived_from_id, local.id)
    assert.equal(copy.source_id, null)
    assert.equal(copy.library_copy_id, null)
    const members = await rows(copy)
    assert.equal(members.length, 2)
    const selected = members.find(row => row.file_id === other.file_id)
    assert.ok(selected.is_primary && selected.is_view_default)
    assert.notEqual(selected.id, other.id)
    assert.ok(members.some(row => row.file_id === front.file_id))
    const detail = await send(file)
    assert.equal(detail.usage_count, 2)
    for (const [actor, image] of [[local, other], [copy, selected]]) {
      assert.ok(detail.asset_locations.some(loc => loc.asset_id === actor.id && loc.image_id === image.id))
    }
    const body = result.request().postDataJSON()
    const reject = async (expected_profile_images, status) => {
      const res = await page.request.post(result.url(), { data: {
        ...body, name: '失败', id: crypto.randomUUID(), expected_profile_images,
      } })
      assert.equal(res.status(), status, await res.text())
      assert.deepEqual(await send(file), detail)
    }
    await reject(body.expected_profile_images.map(row => ({ ...row, copy_primary: true })), 422)
    if (project_id) privatePhoto = body.expected_profile_images
    else await reject(privatePhoto, 409)
    const path = images(copy) + '/' + selected.id
    await send(path, { view_angle: 'LEFT', expected: {
      file_id: selected.file_id, view_angle: 'FRONT', source_default: selected.id, target_default: null,
    } }, 'PATCH')
    assert.ok((await rows(copy)).some(row => row.id === selected.id && row.view_angle === 'LEFT'))
    const { review } = await send(path + '/removal')
    assert.ok((await page.request.delete(path + '?review=' + review)).ok())
    assert.deepEqual(await rows(local), initial)
    assert.equal((await send(file)).usage_count, 1)
    assert.equal((await page.request.delete(file)).status(), 409)
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), originals.get(other.file_id))
    assert.deepEqual(await send(tasks), before)
  }
} finally {
  await cleanup()
}
