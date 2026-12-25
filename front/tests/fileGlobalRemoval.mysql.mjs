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
const browser = await chromium.launch()
try {
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const image = await upload('shared')
  console.log(run, image.id)
  const path = files + '/' + image.id
  await data(await admin.put(path + '/projects/' + b + '?request_id=' + randomUUID()))
  await grant('operate', 'operate')
  const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
  page.setDefaultTimeout(12000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await page.goto(web + '/files')
  const preview = page.getByRole('button', { name: '预览' + image.name })
  await preview.click()
  const dialog = page.getByRole('dialog')
  const start = dialog.getByRole('button', { name: '从项目移除', exact: true })
  await dialog.getByText('#' + image.id).waitFor()
  await start.click()
  const target = dialog.getByLabel('移除归属的项目')
  const confirm = dialog.getByRole('button', { name: '确认移除' })
  assert.ok(await target.evaluate(el => el === document.activeElement))
  assert.equal(await confirm.count(), 0)
  await target.selectOption(b)
  await dialog.getByText('从项目移除 · ' + b + ' · #' + b).waitFor()
  await target.selectOption(a)
  await dialog.getByText('从项目移除 · ' + a + ' · #' + a).waitFor()
  await dialog.getByText(/保留原件/).waitFor()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await dialog.locator('button:focus').filter({ hasText: '从项目移除' }).waitFor()
  assert.deepEqual((await data(await admin.get(path))).projects, { [a]: a, [b]: b })
  await start.click()
  await target.selectOption(a)
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual((await data(await admin.get(path))).projects, { [b]: b })
  assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  async function checkRetained(inUse) {
    await page.goto(web + '/projects/' + a + '?tab=files')
    await page.getByText(/暂无文件/).waitFor()
    for (const route of ['/projects/' + b + '?tab=files', '/files']) {
      await page.goto(web + route)
      await preview.click()
      await dialog.getByText('#' + image.id).waitFor()
      if (inUse) await dialog.getByText(new RegExp('scene-' + b)).waitFor()
      assert.equal(await dialog.getByRole('link', { name: a, exact: true }).count(), 0)
      await dialog.getByRole('link', { name: b, exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
    assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  }
  await checkRetained(false)
  const remove = path + '/projects/' + a
  await data(await admin.put(remove + '?request_id=' + randomUUID()))
  const scenes = studio + '/entities/scene'
  const references = [{ file_id: image.id, role: 'design' }]
  for (const id of [a, b]) await data(await admin.post(scenes, { data: { id, project_id: id, name: 'scene-' + id, references } }))
  await grant('read', 'none')
  await page.reload()
  await preview.click()
  await dialog.getByText(new RegExp('scene-' + a)).waitFor()
  assert.equal(await start.count(), 0)
  assert.equal((await member.delete(remove + '?request_id=' + randomUUID())).status(), 403)
  await grant('operate', 'none')
  await page.reload()
  await preview.click()
  await start.click()
  assert.deepEqual(await target.locator('option').evaluateAll(options => options.map(o => o.value)), ['', a])
  assert.ok(!(await dialog.innerText()).includes(b))
  const detail = await data(await member.get(path))
  assert.ok(!JSON.stringify(detail).includes(b))
  assert.equal(detail.usage_count, null)
  await target.selectOption(a)
  await grant('read', 'none')
  await confirm.click()
  await dialog.getByText(/移除被拒/).waitFor()
  await dialog.getByText(/无权访问此项目/).waitFor()
  assert.ok(await confirm.isDisabled())
  assert.deepEqual((await data(await admin.get(path))).projects, { [a]: a, [b]: b })
  await grant('operate', 'none')
  await page.reload()
  await preview.click()
  await start.click()
  await target.selectOption(a)
  await confirm.click()
  await dialog.getByText(/仍有使用或保护尚未核清/).waitFor()
  await data(await admin.patch(scenes + '/' + a, { data: { references: [] } }))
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
    const confirm = modal.getByRole('button', { name: zh ? '确认移除' : 'Confirm removal' })
    for (const [width, height] of sizes) {
      await layout.setViewportSize({ width, height })
      if (width < 768) await open.tap()
      else await open.click()
      await modal.getByRole('button', { name: zh ? '从项目移除' : 'Remove from project' }).click()
      await modal.getByLabel(zh ? '移除归属的项目' : 'Project to remove this file from').selectOption(a)
      await modal.getByText(zh ? /可能失去/ : /may lose access/).waitFor()
      await confirm.click({ trial: true })
      assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await layout.keyboard.press('Escape')
      await modal.waitFor({ state: 'hidden' })
    }
    console.log(locale, theme, '10 layouts')
    await layout.close()
  }
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await member.get(path)).status(), 404)
  const retained = await data(await admin.get(path))
  assert.deepEqual(retained.projects, { [b]: b })
  assert.deepEqual(retained.asset_locations.map(location => location.asset_id), [b])
  await grant('operate', 'read')
  await checkRetained(true)
} finally {
  await browser.close()
  await member.dispose()
  await admin.dispose()
}
