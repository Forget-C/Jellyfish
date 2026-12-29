// C-06 独立空库，每份合成原件只保留一处实际用途。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'
import { storyboardRequests } from './browser-runtime.mjs'
import { createImageProvider } from './fileGeneration.helpers.mjs'

const { S12A_FRONT: web, S12A_API: baseURL, SYNTH_GRANTS: grants } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/t\d{2}\.\w+\/grants\.json$/)
const studio = baseURL + '/api/v1/studio'
const files = studio + '/files/'
const admin = await request.newContext({ baseURL })
const browser = await chromium.launch()
let provider
try {
  provider = await createImageProvider(admin)
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(12000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  const { send } = storyboardRequests(page)
  const project_id = randomUUID()
  await send(studio + '/projects', { id: project_id, name: '海港', style: '真人都市' })
  await page.setContent('<body style="background:teal">港口</body>')
  const buffer = await page.screenshot()
  const upload = async (name, extra = {}) => {
    const file = { name: name + '.png', mimeType: 'image/png', buffer }
    const res = await admin.post(files + 'upload', { multipart: { project_id, file, ...extra } })
    assert.ok(res.ok(), await res.text())
    return (await res.json()).data
  }
  const unused = async file => {
    const detail = await send(files + file.id)
    assert.equal(detail.usage_status, 'unused')
    assert.equal(detail.usage_count, 0)
    assert.equal(detail.deletion_project_id, project_id)
    assert.deepEqual(await (await admin.get(files + file.id + '/download')).body(), buffer)
  }
  const used = async (file, label) => {
    const path = files + file.id
    const detail = await send(path)
    assert.equal(detail.usage_status, 'in_use')
    assert.equal(detail.usage_count, 1)
    assert.equal(detail.deletion_project_id, null)
    assert.equal((await admin.delete(path, { params: { project_id } })).status(), 409)
    assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
    if (label) {
      await page.goto(web + '/projects/' + project_id + '?tab=files')
      await page.getByRole('button', { name: '预览' + file.name, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('link', { name: label }).waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
    return detail
  }
  const remaining = []
  for (const [kind, name] of [['scene', '码头'], ['prop', '背包'], ['costume', '雨衣']]) {
    const base = studio + '/entities/' + kind
    const asset = await send(base, { id: randomUUID(), project_id, name })
    const url = base + '/' + asset.id
    const old = await upload(kind + '-old')
    const current = await upload(kind + '-new')
    const first = await send(url + '/images', { file_id: old.id })
    const check = async (file, member, label) => {
      const detail = await used(file, label)
      assert.deepEqual(detail.asset_locations.map(row => [row.kind, row.asset_id, row.image_id]), [[kind, asset.id, member.id]])
      assert.equal((await send(url + '/images')).items.find(item => item.id === member.id).file_id, file.id)
    }
    await check(old, first, new RegExp(name))
    const next = await send(url + '/images', { file_id: current.id })
    await send(url + '/images/' + next.id, { is_primary: true }, 'PATCH')
    assert.equal((await send(url + '/images')).items.find(row => row.is_primary).id, next.id)
    await check(old, first)
    await send(url + '/images/' + first.id, undefined, 'DELETE')
    await unused(old)
    await check(current, next)
    remaining.push(() => check(current, next))
    console.log(kind, old.id, current.id)
  }
  const ref = await upload('layout-old')
  const replacement = await upload('layout-new')
  const scenes = studio + '/entities/scene'
  const layout = file => [{ file_id: file.id, role: 'layout' }]
  const scene = await send(scenes, { id: randomUUID(), project_id, name: '候船室', references: layout(ref) })
  const location = scenes + '/' + scene.id
  const reference = async file => {
    const detail = await used(file, /候船室.*长期参考（布局）/)
    assert.deepEqual(detail.asset_locations.map(row => [row.kind, row.asset_id, row.reference_role]),
      [['scene', scene.id, 'layout']])
    assert.equal((await send(location)).references[0].file_id, file.id)
  }
  await reference(ref)
  await send(location, { references: layout(replacement), supplementary_info: '旧图 ' + ref.id }, 'PATCH')
  await unused(ref)
  await reference(replacement)
  assert.ok((await send(location)).supplementary_info.includes(ref.id))
  console.log('reference', ref.id, replacement.id)
  // 画布封面直接使用原件；项目设置另存专属副本，原件不增加使用处数。
  const chapter = randomUUID()
  await send(studio + '/chapters', { id: chapter, project_id, index: 1, title: '靠岸', raw_text: '靠岸。' })
  const query = '?project_id=' + project_id
  const canvas = await send(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID(), {})
  const target = studio + '/generation-canvases/' + canvas.id + query
  const before = await upload('before')
  const after = await upload('after')
  for (const file of [before, after]) {
    const snapshot = await send(target)
    await send(target, { expected_revision: snapshot.revision, request_id: randomUUID(),
      document: { ...snapshot.document, cover_file_id: file.id } }, 'PUT')
    assert.equal((await send(target)).document.cover_file_id, file.id)
    const detail = await used(file, /画布封面/)
    assert.deepEqual(detail.canvas_locations.map(row => [row.canvas_id, row.kind]), [[canvas.id, 'cover']])
  }
  await unused(before)
  const project = studio + '/projects/' + project_id
  const setCover = async source => {
    const { cover_file_id: id } = await send(project, { cover_file_id: source.id }, 'PATCH')
    assert.ok(id && id !== source.id)
    assert.equal((await send(project)).cover_file_id, id)
    assert.equal((await admin.delete(files + id)).status(), 409)
    assert.deepEqual(await (await admin.get(files + id + '/download')).body(), buffer)
    await page.goto(web + '/projects/' + project_id + '?tab=settings')
    const preview = page.getByRole('img', { name: '项目封面预览' })
    await preview.evaluate(img => img.decode())
    assert.ok((await preview.getAttribute('src')).includes(id))
    return id
  }
  const oldCover = await setCover(before)
  await unused(before)
  const newCover = await setCover(after)
  assert.notEqual(oldCover, newCover)
  assert.equal((await admin.get(files + oldCover + '/download')).status(), 410)
  await unused(before)
  await used(after)
  console.log('canvas and project covers', before.id, after.id, oldCover, newCover)
  const unknown = await upload('unknown', { usage_kind: 'legacy_unknown', source_ref: 'unknown' })
  const path = files + unknown.id
  const detail = await send(path)
  assert.equal(detail.usage_status, 'unknown')
  assert.equal(detail.deletion_project_id, null)
  assert.equal((await admin.delete(path, { params: { project_id } })).status(), 409)
  assert.deepEqual(await send(path), detail)
  assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
  await unused(await upload('unused'))
  for (const check of remaining) await check()
  await reference(replacement)
  assert.deepEqual(provider.calls, [])
  console.log('unknown', unknown.id, 'model requests', provider.calls.length)
} finally {
  await browser.close()
  provider?.close()
  await admin.dispose()
}
