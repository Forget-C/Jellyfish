// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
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
  const image = await upload('ordinary')
  console.log(run, image.id)
  const path = files + '/' + image.id
  await data(await admin.put(path + '/projects/' + b + '?request_id=' + randomUUID()))
  const actor = studio + '/entities/actor/' + run
  await data(await admin.post(studio + '/entities/actor', { data: { id: run, name: run, project_id: a } }))
  const add = async (url, file_id, extra = {}) =>
    data(await admin.post(url + '/images', { data: { file_id, ...extra } }))
  const first = await add(actor, image.id)
  const locations = async (client = admin) => (await data(await client.get(path))).asset_locations
  assert.deepEqual((await locations()).map(row => [row.kind, row.asset_id, row.image_id]), [['actor', run, first.id]])
  const second = await add(actor, image.id, { view_angle: 'LEFT' })
  const role = studio + '/entities/character/' + run
  const references = ['identity', 'style'].map(role => ({
    role, file_id: image.id, source_kind: 'actor', source_id: run, source_image_id: first.id,
  }))
  await data(await admin.post(studio + '/entities/character', { data: { id: run, name: run, project_id: a, references } }))
  const alternate = await upload('primary')
  const primary = await add(actor, alternate.id)
  await data(await admin.patch(actor + '/images/' + primary.id, { data: {
    is_primary: true, expected_choice: { file_id: primary.file_id, view_angle: primary.view_angle, primary: first.id },
  } }))
  assert.deepEqual((await locations()).map(row => [row.kind, row.image_id, row.reference_role]), [
    ['actor', first.id, null], ['actor', second.id, null], ['character', null, 'identity'], ['character', null, 'style'],
  ])
  for (const kind of ['scene', 'costume', 'prop']) {
    const url = studio + '/entities/' + kind
    await data(await admin.post(url, { data: { id: run, name: kind + run, project_id: a } }))
    await add(url + '/' + run, image.id)
  }
  await add(role, image.id)
  await data(await admin.patch(actor, { data: { name: 'renamed-' + run, expected_settings: { name: run } } }))
  assert.equal((await locations())[0].asset_name, 'renamed-' + run)
  assert.equal((await locations()).length, 8)
  assert.equal((await data(await admin.get(path))).usage_count, 8)
  const protectedPhotoPath = actor + '/images/' + first.id
  const protectedPhotoPathReview = await data(await admin.get(protectedPhotoPath + '/removal'))
  assert.equal((await admin.delete(protectedPhotoPath, { params: { review: protectedPhotoPathReview.review } })).status(), 409)
  const removedPhotoPath = actor + '/images/' + second.id
  const removedPhotoPathReview = await data(await admin.get(removedPhotoPath + '/removal'))
  await data(await admin.delete(removedPhotoPath, { params: { review: removedPhotoPathReview.review } }))
  assert.equal((await locations()).length, 7)
  assert.equal((await data(await admin.get(path))).usage_count, 7)
  assert.ok(!(await locations()).some(row => row.kind === 'actor' && row.image_id === second.id))
  const cover = (await data(await admin.patch(studio + '/projects/' + a, { data: { cover_file_id: image.id } }))).cover_file_id
  assert.ok(cover && cover !== image.id)
  assert.equal((await admin.get(files + '/' + cover)).status(), 404)
  assert.deepEqual(await (await admin.get(files + '/' + cover + '/download')).body(), buffer)
  await grant('read', 'none')
  assert.deepEqual(await locations(member), await locations())
  assert.equal((await member.get(path, { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)
  const visible = await data(await member.get(path))
  assert.equal(visible.usage_count, null)
  assert.equal(visible.visible_usage_count, 7)
  await data(await admin.post(studio + '/entities/actor', { data: { id: b, name: b, project_id: b } }))
  await add(studio + '/entities/actor/' + b, image.id)
  assert.deepEqual(await data(await member.get(path)), visible)
  assert.equal((await locations()).length, 8)
  assert.equal((await data(await admin.get(path))).usage_count, 8)
  await grant('none', 'none')
  assert.equal((await member.get(path)).status(), 404)
  await grant('read', 'none')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
    page.setDefaultTimeout(6000)
    const project = web + '/projects/' + a + '?tab='
    for (const url of [web + '/files', project + 'files']) {
      await page.goto(url)
      await page.getByRole('button', { name: '预览' + image.name, exact: true }).click()
      const modal = page.getByRole('dialog')
      await modal.getByText("使用中 · 可见位置 7 处，完整使用情况未核清", { exact: true }).waitFor()
      await modal.getByText('资产与封面 · 可见 7 处').waitFor()
      const link = modal.getByRole('link', { name: /renamed-/ })
      const [asset] = await Promise.all([page.waitForEvent('popup'), link.click()])
      const selected = asset.getByRole('button', { name: '预览正面图片 ' + first.id, pressed: true, exact: true })
      await selected.waitFor({ timeout: 8000 })
      await asset.reload()
      await selected.waitFor({ timeout: 8000 })
      await asset.close()
      await modal.getByText(/长期参考/).first().waitFor()
    }
    const detail = page.getByRole('dialog')
    const [reference] = await Promise.all([
      page.waitForEvent('popup'), detail.getByRole('link', { name: /长期参考/ }).first().click(),
    ])
    await reference.getByRole('heading', { name: run, exact: true }).waitFor({ timeout: 8000 })
    assert.equal(new URL(reference.url()).pathname, '/projects/' + a + '/roles/' + run + '/edit')
    await reference.close()
    const sizes = [[1920,1080], [1440,900], [1366,768], [1024,768], [1024,440],
      [390,844], [375,768], [767,800], [768,800], [683,384]]
    for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
      const layout = await browser.newPage({ locale, extraHTTPHeaders: headers, hasTouch: true })
      layout.setDefaultTimeout(8000)
      await layout.addInitScript(({ locale, theme }) => {
        localStorage.setItem('jellyfish_language', locale)
        localStorage.setItem('jellyfish_appearance', theme)
      }, { locale, theme })
      for (const url of [web + '/files', project + 'files']) {
        await layout.goto(url)
        const open = layout.getByRole('button', { name: (locale === 'zh-CN' ? '预览' : 'Preview ') + image.name })
        const modal = layout.getByRole('dialog')
        const link = modal.getByRole('link', { name: /renamed-/ })
        for (const [width, height] of sizes) {
          await layout.setViewportSize({ width, height })
          if (width < 768) await open.tap()
          else await open.press('Enter')
          await modal.getByText(/可见 7 处|7 visible uses/).waitFor()
          await link.click({ trial: true })
          assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
          await layout.keyboard.press('Escape')
          await modal.waitFor({ state: 'hidden' })
        }
      }
      console.log(locale, theme, '10 layouts, both directories')
      await layout.close()
    }
    await page.goto(project + 'dashboard')
    await page.getByRole('link', { name: '在项目设置中管理封面' }).click()
    const preview = page.getByRole('img', { name: '项目封面预览' })
    await preview.waitFor()
    assert.ok((await preview.getAttribute('src')).includes(cover))

    await page.goto(project + 'files')
    await page.getByRole('button', { name: '预览' + image.name, exact: true }).click()
    const sceneLink = detail.getByRole('link', { name: new RegExp('scene' + run) })
    await sceneLink.waitFor()
    const scene = (await locations()).find(row => row.kind === 'scene')
    await data(await admin.delete(studio + '/entities/scene/' + run + '/images/' + scene.image_id))
    await add(studio + '/entities/scene/' + run, alternate.id)
    const [stale] = await Promise.all([page.waitForEvent('popup'), sceneLink.click()])
    await stale.getByText('未找到指定图片，请重新核对用途').waitFor({ timeout: 8000 })
    await stale.getByRole('button', { name: /预览正面图片/ }).waitFor({ timeout: 8000 })
    assert.equal(await stale.getByRole('button', { pressed: true, name: /预览正面图片/ }).count(), 0)
    await stale.close()
  } finally {
    await browser.close()
  }
} finally {
  await admin.dispose()
  await member.dispose()
}
