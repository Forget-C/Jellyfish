// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename, readFile } from 'node:fs/promises'
import { chromium, request } from 'playwright'
import { createImageProvider } from './fileGeneration.helpers.mjs'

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
  const file = { name: name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { project_id: a, file } }))
}
let provider
try {
  provider = await createImageProvider(admin)
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const image = await upload(run + 'original')
  const actors = studio + '/entities/actor'
  const source = randomUUID()
  await data(await admin.post(actors, { data: { id: source, name: run, project_id: a } }))
  const sourcePhotos = actors + '/' + source + '/images'
  const side = await data(await admin.post(sourcePhotos, { data: { file_id: image.id, view_angle: 'LEFT' } }))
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
    await editor.getByRole('button', { name: '更多操作', exact: true }).click()
    await editor.getByRole('menuitem', { name: '进入资产库' }).click()
    await editor.getByLabel('副本名称').fill('library-' + run)
    const publishing = editor.waitForResponse(r => r.url().endsWith('/publish-to-library') && r.request().method() === 'POST')
    await editor.getByRole('button', { name: '确认入库' }).click()
    const library = await data(await publishing)
    const picture = async id => (await data(await admin.get(actors + '/' + id + '/images'))).items.find(row => row.file_id).file_id
    const shared = await picture(library.id)
    assert.notEqual(shared, image.id)
    await grant('read', 'operate')
    const target = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
    target.setDefaultTimeout(10000)
    const selectCopy = async () => {
      await target.goto(web + '/projects/' + b + '?tab=actors')
      await target.getByRole('button', { name: '新建', exact: true }).click()
      await target.getByRole('button', { name: /^从资产库导入/ }).click()
      await target.getByLabel('选择library-' + run).click()
    }
    const confirmCopy = async () => {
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
      assert.equal(detail.asset_locations[0].view_angle, 'LEFT')
      assert.equal(detail.name, id === image.id ? image.name : 'portrait-' + id)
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
    const copiedName = (await data(await member.get(files + '/' + copied))).name
    await target.goto(web + '/projects/' + b + '?tab=files')
    const download = target.getByRole('button', { name: '下载' + copiedName })
    await download.waitFor()
    await target.reload()
    const [saved] = await Promise.all([target.waitForEvent('download'), download.click()])
    assert.deepEqual(await readFile(await saved.path()), buffer)
    await target.getByRole('button', { name: '预览' + copiedName }).click()
    const modal = target.getByRole('dialog')
    const copyLink = modal.getByRole('link', { name: /演员 · library-.*档案照 · 侧面/ })
    const [copyEditor] = await Promise.all([target.waitForEvent('popup'), copyLink.click()])
    const copyMember = (await data(await member.get(files + '/' + copied))).asset_locations[0].image_id
    await copyEditor.getByRole('button', { name: '预览侧面图片 ' + copyMember, exact: true, pressed: true }).waitFor({ timeout: 10000 })
    await copyEditor.close()
    await modal.locator('img').first().evaluate(img => img.decode())

    // C-01 不再是主图且已换角的演员仍占用档案照，逐成员移除。
    const front = await upload(run + '-front')
    const main = await data(await admin.post(sourcePhotos, { data: { file_id: front.id, view_angle: 'FRONT' } }))
    await data(await admin.patch(sourcePhotos + '/' + main.id, { data: {
      is_primary: true, expected_choice: { file_id: front.id, view_angle: 'FRONT', primary: side.id },
    } }))
    const cast = studio + '/entities/character'
    const roleId = randomUUID()
    await data(await admin.post(cast, { data: { id: roleId, name: roleId, project_id: a } }))
    const replacement = randomUUID()
    await data(await admin.post(actors, { data: { id: replacement, name: replacement, project_id: a } }))
    const checkSide = async () => {
      const detail = await data(await admin.get(files + '/' + image.id))
      assert.equal(detail.usage_count, 1)
      assert.deepEqual(detail.asset_locations.map(row => [row.asset_id, row.image_id, row.view_angle]), [[source, side.id, 'LEFT']])
      assert.equal(detail.can_request_deletion, false)
      assert.equal((await admin.delete(files + '/' + image.id, { params: { project_id: a } })).status(), 409)
    }
    await checkSide()
    for (const [actor_id, expected_actor_id] of [[source, null], [replacement, source], [null, replacement]]) {
      await data(await admin.put(cast + '/' + roleId + '/default-actor', { data: { actor_id, expected_actor_id } }))
      await checkSide()
    }
    const back = await data(await admin.post(sourcePhotos, { data: { file_id: image.id, view_angle: 'BACK' } }))
    const both = await data(await admin.get(files + '/' + image.id))
    assert.equal(both.usage_count, 2)
    assert.deepEqual(both.asset_locations.map(row => [row.image_id, row.view_angle]), [[side.id, 'LEFT'], [back.id, 'BACK']])
    await page.goto(web + '/files')
    await page.getByRole('button', { name: '预览' + image.name, exact: true }).click()
    for (const [photo, label] of [[side, '侧面'], [back, '背面']]) {
      const link = page.getByRole('dialog').getByRole('link', { name: new RegExp('档案照 · ' + label + ' #' + photo.id + '$') })
      const [located] = await Promise.all([page.waitForEvent('popup'), link.click()])
      await located.getByRole('button', { name: '预览' + label + '图片 ' + photo.id, pressed: true, exact: true }).waitFor({ timeout: 10000 })
      await located.close()
    }
    const removeBack = sourcePhotos + '/' + back.id
    const reviewed = await data(await admin.get(removeBack + '/removal'))
    await data(await admin.delete(removeBack, { params: { review: reviewed.review } }))
    await checkSide()
    assert.equal((await data(await admin.get(sourcePhotos))).items.find(row => row.is_primary).id, main.id)
    for (const id of [front.id, image.id, shared, copied]) {
      const reader = id === shared || id === copied ? member : admin
      assert.deepEqual(await (await reader.get(files + '/' + id + '/download')).body(), buffer)
    }
    console.log('C-01', source, side.id, back.id, main.id, copyMember)

    const original = await data(await admin.get(files + '/' + image.id))
    const sourceImage = original.asset_locations[0].image_id
    const references = [{ role: 'identity', file_id: image.id, source_kind: 'actor', source_id: source, source_image_id: sourceImage }]
    await data(await admin.post(studio + '/entities/character', { data: { id: run, name: run, project_id: a, references } }))
    assert.equal((await data(await admin.get(files + '/' + image.id))).usage_count, 2)
    const protectedPhotoPath = actors + '/' + source + '/images/' + sourceImage
    const protectedPhotoPathReview = await data(await admin.get(protectedPhotoPath + '/removal'))
    assert.equal((await admin.delete(protectedPhotoPath, { params: { review: protectedPhotoPathReview.review } })).status(), 409)
    assert.deepEqual(await (await admin.get(files + '/' + image.id + '/download')).body(), buffer)

    const ordinary = await upload(run + 'original')
    assert.notEqual(ordinary.id, image.id)
    const path = files + '/' + ordinary.id
    await data(await admin.put(path + '/projects/' + b + '?request_id=' + randomUUID()))
    assert.deepEqual(Object.keys((await data(await admin.get(path))).projects).sort(), [a, b])
    assert.deepEqual(Object.keys((await data(await member.get(path))).projects), [b])
    assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
    console.log('shared original', ordinary.id)

    // 修改来源后，只有乙操作权的另一会话可以独立选用副本和共享原件。
    await data(await admin.patch(actors + '/' + source, {
      data: { name: run + '-renamed', expected_settings: { name: run } },
    }))
    await grant('none', 'operate')
    assert.equal((await member.get(actors + '/' + source)).status(), 403)
    assert.ok(!JSON.stringify(await fromLibrary()).includes(source))
    const picked = []
    for (const id of [copied, ordinary.id]) {
      const actor = randomUUID()
      await data(await member.post(actors, { data: { id: actor, name: actor, project_id: b } }))
      await data(await member.post(actors + '/' + actor + '/images', { data: { file_id: id, view_angle: 'FRONT' } }))
      assert.equal(await picture(actor), id)
      picked.push(actor)
    }

    // 仅删除本次新上传、与乙演员副本同名同字节的独立合成样本。
    const disposable = await upload(copiedName)
    const remove = files + '/' + disposable.id
    assert.equal(disposable.name, copiedName)
    const ids = [image.id, shared, copied, ordinary.id, disposable.id]
    assert.equal(new Set(ids).size, 5)
    await page.goto(web + '/files')
    for (const id of ids) await page.locator('article [title="' + id + '"]').waitFor()
    assert.equal(await page.getByRole('button', { name: '预览' + copiedName, exact: true }).count(), 2)
    const review = await data(await admin.get(remove))
    assert.equal(review.usage_count, 0)
    assert.equal(review.deletion_project_id, a)
    assert.deepEqual(review.projects, { [a]: a })
    assert.deepEqual(await (await admin.get(remove + '/download')).body(), buffer)
    await data(await admin.delete(remove, { params: { project_id: a } }))
    const deadline = Date.now() + 60000
    while ((await data(await admin.get(remove))).deletion_status !== 'deleted') {
      assert.ok(Date.now() < deadline, 'Worker 未完成删除')
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    assert.equal((await admin.get(remove + '/download')).status(), 410)
    for (const [id, owners, assets] of [
      [image.id, [a], [source]], [shared, [], [library.id]],
      [copied, [b], [local.id, picked[0]]], [ordinary.id, [a, b], [picked[1]]],
    ]) {
      const detail = await data(await admin.get(files + '/' + id))
      assert.deepEqual(Object.keys(detail.projects).sort(), owners)
      // 来源还保留角色的长期参考，角色没有演员相册。
      const expected = id === image.id ? [...assets, run] : assets
      assert.deepEqual(detail.asset_locations.map(loc => loc.asset_id).sort(), expected.sort())
      assert.equal(detail.can_request_deletion, false)
      assert.equal(detail.deletion_project_id, null)
      for (const actor of assets) assert.equal(await picture(actor), id)
      const reader = id === image.id ? admin : member
      assert.deepEqual(await (await reader.get(files + '/' + id + '/download')).body(), buffer)
    }
    console.log('deleted', disposable.id, 'retained', image.id, shared, copied, ordinary.id)

    // S05a.5 已关闭角色相册写入及角色直接入库，不能通过旧入口复制文件。
    const role = studio + '/entities/character/' + run
    assert.equal((await admin.post(role + '/images', { data: { file_id: image.id } })).status(), 409)
    assert.equal((await admin.post(role + '/publish-to-library', {
      data: { name: 'converted-' + run, expected_profile_images: [] },
    })).status(), 409)
    assert.deepEqual(provider.calls, [])
    console.log('model requests', provider.calls.length)
  } finally {
    await browser.close()
  }
} finally {
  provider?.close()
  await admin.dispose()
  await member.dispose()
}
