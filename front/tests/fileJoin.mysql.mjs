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
const [a, b, c] = ['-a', '-b', '-c'].map(s => run + s)
const admin = await request.newContext({ baseURL })
const headers = { 'X-Synth-User': 'operator' }
const member = await request.newContext({ baseURL, extraHTTPHeaders: headers })
async function grant(source, target, third = 'operate') {
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: source, [b]: target, [c]: third } } }))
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
  const usage = { project_id: b, usage_kind: 'upload' }
  assert.equal((await member.patch(path, { data: { usage } })).status(), 403)
  assert.deepEqual(Object.keys((await data(await admin.get(path))).projects), [a])
  await grant('operate', 'operate')
  const privateImage = await upload('exclusive')
  const entity = randomUUID()
  await data(await admin.post(studio + '/entities/actor', { data: { id: entity, name: entity, project_id: a } }))
  await data(await admin.post(studio + '/entities/actor/' + entity + '/images', { data: { file_id: privateImage.id } }))
  assert.equal((await member.patch(files + '/' + privateImage.id, { data: { usage } })).status(), 403)
  const look = await upload('look', { usage_kind: 'character_look' })
  assert.equal((await admin.patch(files + '/' + look.id, { data: { usage } })).status(), 403)
  const join = path + '/projects/' + b
  await grant('read', 'operate')
  assert.equal((await member.put(join + '?request_id=' + randomUUID())).status(), 403)
  await grant('operate', 'read')
  assert.equal((await member.put(join + '?request_id=' + randomUUID())).status(), 403)
  assert.equal((await admin.put(join + '?request_id=' + randomUUID(), { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)
  assert.deepEqual(Object.keys((await data(await admin.get(path))).projects), [a])
  await grant('operate', 'operate')
  const attempts = await Promise.all([member.put(join + '?request_id=' + randomUUID()), admin.put(join + '?request_id=' + randomUUID())])
  assert.deepEqual((await Promise.all(attempts.map(data))).sort(), [false, true])
  assert.equal(await data(await member.put(join + '?request_id=' + randomUUID())), false)
  const detail = await data(await admin.get(path))
  assert.deepEqual(detail.usages.map(row => row.project_id).sort(), [a, b])
  assert.equal(detail.usage_count, 0)
  await grant('operate', 'read')
  const targets = await data(await member.get(path + '/projects'))
  assert.deepEqual(targets, { [a]: a, [c]: c })
  assert.equal((await member.put(join + '?request_id=' + randomUUID())).status(), 403)
  await grant('operate', 'operate')
  for (const item of [privateImage, look]) {
    const restricted = files + '/' + item.id
    assert.equal((await admin.put(restricted + '/projects/' + b + '?request_id=' + randomUUID())).status(), 403)
    assert.deepEqual(Object.keys((await data(await admin.get(restricted))).projects), [a])
  }
  const browser = await chromium.launch()
  try {
    const sizes = [[1920,1080], [1440,900], [1366,768], [1024,768], [1024,440],
      [390,844], [375,768], [767,800], [768,800], [683,384]]
    for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
      const layout = await browser.newPage({ locale, extraHTTPHeaders: headers, hasTouch: true })
      layout.setDefaultTimeout(10000)
      await layout.addInitScript(({ url, locale, theme }) => {
        window.__ENV = { BACKEND_URL: url }
        localStorage.setItem('jellyfish_language', locale)
        localStorage.setItem('jellyfish_appearance', theme)
      }, { url: baseURL, locale, theme })
      await layout.goto(web + '/files')
      const zh = locale === 'zh-CN'
      const open = layout.getByRole('button', { name: (zh ? '预览' : 'Preview ') + image.name })
      const modal = layout.getByRole('dialog')
      const confirm = modal.getByRole('button', { name: zh ? '确认加入项目' : 'Confirm and add to project' })
      for (const [width, height] of sizes) {
        await layout.setViewportSize({ width, height })
        if (width < 768) await open.tap()
        else await open.click()
        await modal.getByRole('combobox').selectOption(c)
        await modal.getByText(zh ? /共用原件/ : /share the original/).waitFor()
        await confirm.click({ trial: true })
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await layout.keyboard.press('Escape')
        await modal.waitFor({ state: 'hidden' })
      }
      console.log(locale, theme, '10 layouts')
      await layout.close()
    }
    const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
    page.setDefaultTimeout(10000)
    await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
    await page.goto(web + '/files')
    const preview = page.getByRole('button', { name: '预览' + image.name })
    const dialog = page.getByRole('dialog')
    const target = dialog.getByRole('combobox', { name: '目标项目' })
    await preview.click()
    await target.selectOption(b)
    await dialog.getByText('已在此项目中').waitFor()
    await target.selectOption(c)
    await dialog.getByText(/共用原件/).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(Object.keys((await data(await admin.get(path))).projects), [a, b])
    await preview.click()
    await target.selectOption(c)
    const submit = dialog.getByRole('button', { name: '确认加入项目' })
    for (const [source, destination] of [['read', 'operate'], ['operate', 'read']]) {
      await grant(source, source, destination)
      console.log(new Date().toISOString(), 'revoked', source, destination)
      const receipt = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(path + '/projects/' + c))
      await submit.click()
      assert.equal((await receipt).status(), 403)
      await dialog.getByText(/加入失败/).waitFor()
      assert.deepEqual(Object.keys((await data(await admin.get(path))).projects).sort(), [a, b])
      assert.equal((await data(await admin.get(files, { params: { project_id: c } }))).pagination.total, 0)
      assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
      await grant('operate', 'operate')
      await page.reload()
      await preview.click()
      await target.selectOption(c)
    }
    await grant('none', 'none')
    await submit.click()
    await dialog.getByText(/加入失败/).waitFor()
    assert.deepEqual(Object.keys((await data(await admin.get(path))).projects), [a, b])
    await grant('operate', 'operate')
    await submit.click()
    await dialog.getByText('已加入项目').waitFor()
    await page.reload()
    await preview.click()
    const [destination] = await Promise.all([
      page.waitForEvent('popup'), dialog.getByRole('link', { name: c }).click(),
    ])
    await destination.getByRole('button', { name: '下载' + image.name }).waitFor()
    await destination.close()
    for (const id of [a, b, c]) {
      const listing = await data(await member.get(files, { params: { project_id: id } }))
      const matches = listing.items.filter(item => item.id === image.id)
      assert.equal(matches.length, 1)
      assert.deepEqual(await (await member.get(files + '/' + matches[0].id + '/download')).body(), buffer)
    }
    const actors = studio + '/entities/actor'
    assert.equal((await data(await admin.get(actors, { params: { project_id: c } }))).pagination.total, 0)
    const actor = randomUUID()
    await data(await member.post(actors, { data: { id: actor, name: actor, project_id: c } }))
    const pictures = actors + '/' + actor + '/images'
    await data(await member.post(pictures, { data: { file_id: image.id } }))
    assert.ok((await data(await member.get(pictures))).items.some(row => row.file_id === image.id))
  } finally {
    await browser.close()
  }
} finally {
  await admin.dispose()
  await member.dispose()
}
