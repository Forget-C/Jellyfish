// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename, readFile } from 'node:fs/promises'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?(?:t\d{2}\.\w+|s12a\d{2})\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const [a, b] = ['-a', '-b'].map(s => run + s)
const admin = await request.newContext({ baseURL })
const headers = { 'X-Synth-User': 'operator' }
const member = await request.newContext({ baseURL, extraHTTPHeaders: headers })
async function grant(source, target) {
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: source, [b]: target } } }))
  await rename(grants + '.new', grants)
  console.log(run, new Date().toISOString(), source, target)
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
async function upload(name) {
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { project_id: a, file } }))
}
try {
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const image = await upload('original')
  const actors = studio + '/entities/actor'
  const source = randomUUID()
  await data(await admin.post(actors, { data: { id: source, name: run, project_id: a } }))
  await data(await admin.post(actors + '/' + source + '/images', { data: { file_id: image.id } }))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(10000)
    await page.goto(web + '/projects/' + a + '?tab=files')
    await page.getByRole('button', { name: '预览' + image.name }).click()
    const [editor] = await Promise.all([
      page.waitForEvent('popup'), page.getByRole('dialog').getByRole('link', { name: new RegExp('演员 · ' + run) }).click(),
    ])
    editor.setDefaultTimeout(10000)
    await editor.getByRole('button', { name: '进入资产库' }).click()
    await editor.getByLabel('副本名称').fill('library-' + run)
    const publishing = editor.waitForResponse(r => r.url().endsWith('/publish-to-library') && r.request().method() === 'POST')
    await editor.getByRole('button', { name: '确认入库' }).click()
    const library = await data(await publishing)
    const picture = async id => (await data(await admin.get(actors + '/' + id + '/images'))).items[0].file_id
    const shared = await picture(library.id)
    assert.notEqual(shared, image.id)
    await grant('read', 'operate')
    const target = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
    target.setDefaultTimeout(10000)
    async function selectCopy() {
      await target.goto(web + '/projects/' + b + '?tab=actors')
      await target.getByRole('button', { name: '新建', exact: true }).click()
      await target.getByText('从资产库导入').click()
      await target.getByLabel('选择library-' + run).click()
    }
    async function confirmCopy() {
      const receipt = target.waitForResponse(r => r.url().endsWith('/image-source') && r.request().method() === 'POST')
      await target.getByRole('button', { name: '导入', exact: true }).click()
      return receipt
    }
    await selectCopy()
    await grant('read', 'read')
    assert.equal((await confirmCopy()).status(), 403)
    for (const collection of [actors, files]) {
      assert.equal((await data(await admin.get(collection + '?project_id=' + b))).pagination.total, 0)
    }
    assert.equal(await picture(library.id), shared)
    assert.deepEqual(await (await member.get(files + '/' + shared + '/download')).body(), buffer)
    await grant('read', 'operate')
    await selectCopy()
    const local = await data(await confirmCopy())
    const copied = await picture(local.id)
    console.log(run, image.id, shared, copied)
    assert.equal(new Set([image.id, shared, copied]).size, 3)
    for (const [id, projects, asset] of [[image.id, [a], source], [shared, [], library.id], [copied, [b], local.id]]) {
      const detail = await data(await admin.get(files + '/' + id))
      assert.deepEqual(Object.keys(detail.projects), projects)
      assert.equal(detail.usage_count, 1)
      assert.equal(detail.asset_locations[0].asset_id, asset)
      assert.equal(detail.name, image.name)
      assert.deepEqual(await (await member.get(files + '/' + id + '/download')).body(), buffer)
    }
    const fromLibrary = async () => data(await member.get(actors + '/' + library.id))
    assert.equal((await fromLibrary()).source_id, source)
    await grant('none', 'read')
    assert.equal((await member.get(actors + '/' + source)).status(), 403)
    for (const suffix of ['', '/download', '/thumbnail']) {
      assert.equal((await member.get(files + '/' + image.id + suffix)).status(), 404)
    }
    const listed = await data(await member.get(actors + '?q=library-' + run))
    assert.equal(listed.items[0].id, library.id)
    for (const view of [await fromLibrary(), listed.items[0], await data(await member.get(actors + '/' + local.id))]) {
      for (const hidden of [a, image.id, source]) assert.ok(!JSON.stringify(view).includes(hidden), hidden)
    }
    for (const id of [shared, copied]) {
      assert.deepEqual(await (await member.get(files + '/' + id + '/download')).body(), buffer)
      assert.equal((await member.get(files + '/' + id, { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)
    }
    await target.goto(web + '/projects/' + b + '?tab=files')
    const download = target.getByRole('button', { name: '下载' + image.name })
    await download.waitFor()
    await target.reload()
    const [saved] = await Promise.all([target.waitForEvent('download'), download.click()])
    assert.deepEqual(await readFile(await saved.path()), buffer)
    await target.getByRole('button', { name: '预览' + image.name }).click()
    const modal = target.getByRole('dialog')
    await modal.getByRole('link', { name: /演员 · library-/ }).waitFor()
    await modal.locator('img').first().evaluate(img => img.decode())

    const original = await data(await admin.get(files + '/' + image.id))
    const sourceImage = original.asset_locations[0].image_id
    const references = [{ role: 'identity', file_id: image.id, source_kind: 'actor', source_id: source, source_image_id: sourceImage }]
    await data(await admin.post(studio + '/entities/character', { data: { id: run, name: run, project_id: a, references } }))
    assert.equal((await data(await admin.get(files + '/' + image.id))).usage_count, 2)
    const protectedPhotoPath = actors + '/' + source + '/images/' + sourceImage
    const protectedPhotoPathReview = await data(await admin.get(protectedPhotoPath + '/removal'))
    assert.equal((await admin.delete(protectedPhotoPath, { params: { review: protectedPhotoPathReview.review } })).status(), 409)
    assert.deepEqual(await (await admin.get(files + '/' + image.id + '/download')).body(), buffer)

    const ordinary = await upload('original')
    assert.notEqual(ordinary.id, image.id)
    const path = files + '/' + ordinary.id
    await data(await admin.put(path + '/projects/' + b + '?request_id=' + randomUUID()))
    assert.deepEqual(Object.keys((await data(await admin.get(path))).projects).sort(), [a, b])
    assert.deepEqual(Object.keys((await data(await member.get(path))).projects), [b])
    assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
    console.log('shared original', ordinary.id)

    // 角色转化演员还有单独的来源字段，撤权时也不能保留角色编号。
    const role = studio + '/entities/character/' + run
    await data(await admin.post(role + '/images', { data: { file_id: image.id } }))
    const profile = await data(await admin.get(role + '/images'))
    const expected_profile_images = profile.items.filter(row => row.file_id)
      .map(({ id, file_id, view_angle, is_primary, is_view_default }) =>
        ({ id, file_id, view_angle, is_primary, is_view_default }))
    const converted = await data(await admin.post(role + '/publish-to-library', {
      data: { name: 'converted-' + run, expected_profile_images },
    }))
    assert.equal(converted.source_character_id, run)
    const limited = await data(await member.get(actors + '/' + converted.id))
    assert.equal(limited.source_character_id, null)
    assert.equal(limited.source_id, null)
  } finally {
    await browser.close()
  }
} finally {
  await admin.dispose()
  await member.dispose()
}
