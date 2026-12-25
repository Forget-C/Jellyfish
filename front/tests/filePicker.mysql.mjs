import { reviewedPhotos } from './actorPhotoReview.mjs'
// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import { openCanvasCard, openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'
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
const [a, b, c] = ['-a', '-b', '-c'].map(s => run + s)
const admin = await request.newContext({ baseURL })
const headers = { 'X-Synth-User': 'operator' }
const member = await request.newContext({ baseURL, extraHTTPHeaders: headers })
async function grant(source, target) {
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: source, [b]: target, [c]: 'operate' } } }))
  await rename(grants + '.new', grants)
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
async function upload(name, options = {}) {
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { project_id: a, file, ...options } }))
}
try {
  for (const id of [a, b, c]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const image = await upload('ordinary')
  console.log(run, image.id)
  const path = files + '/' + image.id
  await grant('read', 'operate')
  assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  const privateImage = await upload('exclusive')
  async function clip(ext, mimeType, source, ...options) {
    const media = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, ...options, '-f', ext, 'pipe:1'])
    return upload('clip', { file: { name: run + '-' + ext + '.' + ext, mimeType, buffer: media } })
  }
  const audio = await clip('wav', 'audio/wav', 'sine=frequency=440:duration=1')
  const video = await clip('webm', 'video/webm', 'testsrc2=s=128x72:r=10:d=1', '-c:v', 'libvpx')
  const entity = randomUUID()
  await data(await admin.post(studio + '/entities/actor', { data: { id: entity, name: entity, project_id: a } }))
  await data(await admin.post(studio + '/entities/actor/' + entity + '/images', { data: { file_id: privateImage.id } }))
  await grant('operate', 'operate')
  const actors = studio + '/entities/actor'
  const other = randomUUID()
  await data(await admin.post(actors, { data: { id: other, name: other, project_id: c } }))
  const pictures = actors + '/' + other + '/images'
  const attach = async extra => member.post(pictures, { data: { file_id: privateImage.id, ...extra } })
  assert.equal((await attach({})).status(), 403)
  assert.ok([403, 422].includes((await attach({ source_project_id: a })).status()))
  const canvases = studio + '/generation-canvases'
  const free = await data(await admin.post(canvases, { data: { name: run } }))
  const card = { id: 'sample', type: 'content.image', file_id: privateImage.id }
  await data(await admin.put(canvases + '/' + free.id, { data: { expected_revision: free.revision, request_id: randomUUID(),
    document: { ...free.document, cards: [...free.document.cards, card] } } }))
  assert.equal((await attach({})).status(), 403)
  assert.equal((await admin.put(files + '/' + privateImage.id + '/projects/' + c + '?request_id=' + randomUUID())).status(), 403)
  assert.ok(!(await data(await admin.get(pictures))).items.some(item => item.file_id === privateImage.id))
  const libraryActor = await data(await admin.post(actors + '/' + entity + '/publish-to-library', { data: {
    expected_profile_images: reviewedPhotos(await data(await admin.get(actors + '/' + entity + '/images'))),
  } }))
  const copy = (await data(await admin.get(actors + '/' + libraryActor.id + '/images'))).items.find(row => row.file_id)
  assert.ok(copy && copy.file_id !== privateImage.id)
  await grant('none', 'operate')
  assert.equal((await member.get(files + '/' + privateImage.id + '/download')).status(), 404)
  assert.deepEqual(await (await member.get(files + '/' + copy.file_id + '/download')).body(), buffer)
  await grant('operate', 'operate')
  const chapter = randomUUID()
  await data(await admin.post(studio + '/chapters', { data: { id: chapter, project_id: b, index: 1, title: run, raw_text: '开场。' } }))
  const canvas = await data(await admin.post(studio + '/chapters/' + chapter + '/canvases?project_id=' + b + '&request_id=' + randomUUID()))
  const route = canvases + '/' + canvas.id + '?project_id=' + b
  const rejected = await member.put(route, { data: { expected_revision: canvas.revision, request_id: randomUUID(),
    document: { ...canvas.document, cards: [...canvas.document.cards, card] } } })
  assert.match(await rejected.text(), /INVALID_MEDIA_FILE/)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
    page.setDefaultTimeout(12000)
    await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
    await page.goto(web + '/projects/' + b + '/chapters/' + chapter + '/canvases/' + canvas.id)
    await openCardList(page)
    await page.getByRole('button', { name: '图片卡', exact: true }).click()
    const picker = await page.locator('[data-card-id][data-card-type="content.image"]').getAttribute('data-card-id')
    const edit = await openCanvasCard(page, picker)
    const open = edit.getByRole('button', { name: '从素材中选择', exact: true })
    await open.click()
    const library = page.getByRole('dialog', { name: '项目文件库' })
    const browse = library.getByRole('button', { name: '从文件管理加入' })
    const modal = page.getByRole('dialog', { name: '从文件管理加入' })
    const candidate = file => modal.getByRole('button', { name: '预览 ' + file.name + ' · #' + file.id })
    const confirm = modal.getByRole('button', { name: '确认加入项目' })
    const original = async () => assert.deepEqual(Object.keys((await data(await admin.get(path))).projects), [a])
    await browse.click()
    await candidate(privateImage).click()
    await modal.getByText('暂无法加入项目').waitFor()
    await candidate(image).click()
    await modal.getByRole('img', { name: image.name }).evaluate(img => img.decode())
    await confirm.waitFor()
    await original()
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    await original()
    await browse.click()
    const search = modal.getByLabel('搜索素材')
    await search.fill(run)
    const query = page.waitForResponse(r => {
      const url = new URL(r.url())
      return r.request().method() === 'GET' && url.pathname === files && url.searchParams.get('q') === run
    })
    await search.press('Enter')
    const images = await data(await query)
    // 库演员的独立副本不沿用私有文件名，仍可用自己的名称检索。
    assert.deepEqual(images.items.map(row => row.id).sort(), [image.id, privateImage.id].sort())
    const portrait = await data(await member.get(files + '/' + copy.file_id))
    assert.ok(!portrait.name.includes(run))
    const byName = await data(await member.get(files, { params: { q: portrait.name } }))
    assert.deepEqual(byName.items.map(row => row.id), [copy.file_id])
    await candidate(image).click()
    await confirm.waitFor()
    for (const [source, target] of [['none', 'operate'], ['operate', 'read']]) {
      await grant(source, target)
      const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(path + '/projects/'))
      await confirm.click()
      assert.ok([403, 404].includes((await response).status()))
      await modal.getByText(/加入失败/).waitFor()
      assert.equal(await search.inputValue(), run)
      await original()
      if (source === 'none') {
        await grant('operate', 'operate')
        await candidate(privateImage).click()
        await modal.getByText('暂无法加入项目').waitFor()
        await candidate(image).click()
        await confirm.waitFor()
      }
    }
    assert.equal(await search.inputValue(), run)
    await grant('operate', 'operate')
    await page.reload()
    await openCanvasCard(page, picker)
    await open.click()
    await browse.click()
    await candidate(privateImage).click()
    await modal.getByText('暂无法加入项目').waitFor()
    await candidate(image).click()
    await confirm.click()
    await modal.getByText('已加入项目').waitFor()
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    await library.getByRole('button', { name: '选用 ' + image.name }).waitFor()
    const joined = await data(await admin.get(path))
    assert.deepEqual(Object.keys(joined.projects).sort(), [a, b])
    assert.equal(joined.usage_count, 0)
    for (const kind of ['actor', 'character']) {
      assert.equal((await data(await admin.get(studio + '/entities/' + kind, { params: { project_id: b } }))).pagination.total, 0)
    }
    assert.ok(!(await data(await admin.get(route))).document.cards.some(row => row.file_id === image.id))
    for (const [label, media, other] of [['音频卡', audio, video], ['视频卡', video, audio]]) {
      await page.reload()
      await openCardList(page)
      await page.getByRole('button', { name: label, exact: true }).click()
      const editor = page.getByRole('complementary', { name: label === '音频卡' ? '音频内容卡' : '视频内容卡', exact: true })
      await editor.getByRole('button', { name: '添加媒体', exact: true }).click()
      await page.getByRole('menuitem', { name: '从项目文件选择' }).click()
      await browse.click()
      await candidate(media).waitFor()
      for (const hidden of [image, privateImage, other]) assert.equal(await candidate(hidden).count(), 0)
      await candidate(media).click()
      await confirm.waitFor()
      await page.keyboard.press('Escape')
      await modal.waitFor({ state: 'hidden' })
      assert.deepEqual(Object.keys((await data(await admin.get(files + '/' + media.id))).projects), [a])
    }
    await page.close()
    const reopened = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
    await reopened.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
    await reopened.goto(web + '/projects/' + b + '?tab=files')
    reopened.setDefaultTimeout(15000)
    await reopened.getByRole('button', { name: '下载' + image.name }).waitFor()
    await reopened.reload()
    await reopened.getByRole('button', { name: '下载' + image.name }).waitFor()
    assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
    console.log('picker OK', run, image.id, canvas.id, free.id, privateImage.id, copy.file_id)
    await reopened.close()
    const sample = await upload('long'.repeat(20))
    const sizes = [[1920,1080], [1440,900], [1366,768], [1024,768], [1024,440],
      [390,844], [375,768], [767,800], [768,800], [683,384]]
    for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
      const layout = await browser.newPage({ locale, extraHTTPHeaders: headers, hasTouch: true })
      layout.setDefaultTimeout(12000)
      await layout.addInitScript(({ url, locale, theme }) => {
        window.__ENV = { BACKEND_URL: url }
        localStorage.setItem('jellyfish_language', locale)
        localStorage.setItem('jellyfish_appearance', theme)
      }, { url: baseURL, locale, theme })
      await layout.goto(web + '/projects/' + b + '/chapters/' + chapter + '/canvases/' + canvas.id)
      const zh = locale === 'zh-CN'
      const panel = await openCanvasCard(layout, picker)
      await panel.getByRole('button', { name: zh ? '从素材中选择' : 'Select from media' }).click()
      const title = zh ? '从文件管理加入' : 'Add from file manager'
      await layout.getByRole('button', { name: title }).click()
      const dialog = layout.getByRole('dialog', { name: title })
      await dialog.getByRole('button', { name: (zh ? '预览 ' : 'Preview ') + sample.name }).tap()
      const submit = dialog.getByRole('button', { name: zh ? '确认加入项目' : 'Confirm and add to project' })
      await dialog.getByText(zh ? /共用原件/ : /share the original/).waitFor()
      for (const [width, height] of sizes) {
        await layout.setViewportSize({ width, height })
        await submit.click({ trial: true })
        assert.ok(await dialog.evaluate(el => [...el.querySelectorAll('.ant-modal-body')].every(body => body.scrollWidth <= body.clientWidth + 1)))
      }
      await layout.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      console.log(locale, theme, '10 layouts')
      await layout.close()
    }
  } finally {
    await browser.close()
  }
} finally {
  await admin.dispose()
  await member.dispose()
}
