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
async function retryRefresh(more) {
  const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers, viewport: { width: 900, height: 600 } })
  page.setDefaultTimeout(15000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await grant('operate', 'none')
  // 同秒上传按文件 ID 再排序，取首屏的实际项目文件。
  const stale = more
    ? (await data(await member.get(files + '?project_id=' + a + '&order=updated_at&is_desc=true&page_size=24')))
      .items.find(item => item.name.startsWith(run + '-page-'))
    : await upload('-stale')
  console.log('refresh', more, stale.id)
  await page.goto(web + '/projects/' + a + '?tab=files')
  const preview = page.getByRole('button', { name: '预览' + stale.name })
  await preview.waitFor()
  assert.equal(await page.getByRole('button', { name: '加载更多' }).count(), Number(more))
  await data(await admin.delete(files + '/' + stale.id + '/projects/' + a + '?request_id=' + randomUUID()))
  const offline = page.waitForResponse(response => response.url() === baseURL + files + '/' + stale.id && response.status() === 404)
    .then(() => page.context().setOffline(true))
  await preview.click()
  await offline
  await page.getByText('文件不可用或不属于当前项目').waitFor()
  await page.keyboard.press('Escape')
  const retry = page.getByRole('button', { name: '重试读取文件' })
  await retry.waitFor()
  await page.context().setOffline(false)
  const fresh = await upload('-fresh-' + more)
  const refreshed = page.waitForResponse(response => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname === files && url.searchParams.get('project_id') === a
  })
  await retry.click()
  const response = await refreshed
  assert.equal(new URL(response.url()).searchParams.get('page'), '1')
  assert.ok((await data(response)).items.some(item => item.id === fresh.id))
  await retry.waitFor({ state: 'hidden' })
  // 点击底部重试后回到虚拟列表顶部，核对更新后的首屏。
  await page.locator('.project-files-virtual').evaluate(grid => grid.closest('.app-workspace-scroll').scrollTo(0, 0))
  await page.getByRole('button', { name: '预览' + fresh.name }).waitFor()
  assert.equal(await preview.count(), 0)
  await page.close()
}
async function removeLast(file) {
  const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
  page.setDefaultTimeout(15000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await page.goto(web + '/projects/' + a + '?tab=files')
  await page.getByRole('button', { name: '预览' + file.name }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '从项目移除' }).click()
  await dialog.getByText(/可能失去/).waitFor()
  const cancel = dialog.getByRole('button', { name: /^取\s*消$/ })
  assert.ok(await cancel.evaluate(button => button === document.activeElement))
  await cancel.press('Enter')
  const trigger = dialog.getByRole('button', { name: '从项目移除' })
  await dialog.locator('button:focus').filter({ hasText: '从项目移除' }).waitFor()
  await trigger.press('Enter')
  await dialog.getByRole('button', { name: '确认移除' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByText(/暂无文件/).waitFor()
  await page.goto(web + '/files')
  if (file.name.endsWith('-personal')) {
    await page.getByRole('button', { name: '预览' + file.name }).click()
    await dialog.getByText('#' + file.id).waitFor()
  } else {
    const search = page.getByLabel('搜索文件名或标签')
    await search.fill(file.name)
    await search.press('Enter')
    await page.getByText('无匹配文件').waitFor()
  }
  await page.close()
}
try {
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const image = await upload('ordinary'.repeat(9))
  console.log(run, image.id)
  const path = files + '/' + image.id
  await grant('read', 'none')
  const remove = path + '/projects/' + a
  assert.equal((await member.delete(remove + '?request_id=' + randomUUID())).status(), 403)
  await grant('operate', 'none')
  await removeLast(image)
  assert.deepEqual((await data(await admin.get(path))).projects, {})
  assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
  assert.equal((await member.get(path + '/download')).status(), 404)
  const personal = await data(await member.post(files + '/upload', { multipart: {
    file: { name: run + '-personal.png', mimeType: 'image/png', buffer },
  } }))
  const own = files + '/' + personal.id
  await data(await member.put(own + '/projects/' + a + '?request_id=' + randomUUID()))
  await removeLast(personal)
  assert.deepEqual((await data(await member.get(own))).projects, {})
  assert.deepEqual(await (await member.get(own + '/download')).body(), buffer)
  assert.equal((await admin.get(own + '/download', { headers: { 'X-Synth-User': 'reader' } })).status(), 404)
  assert.equal((await admin.get(own, { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)

  const uploadFile = { name: run + '-canvas.png', mimeType: 'image/png', buffer }
  const canvas = await data(await admin.post(files + '/upload', { multipart: {
    project_id: a, file: uploadFile, usage_kind: 'generation_upload',
  } }))
  const canvasPath = files + '/' + canvas.id
  await data(await admin.put(canvasPath + '/projects/' + b + '?request_id=' + randomUUID()))
  await data(await member.delete(canvasPath + '/projects/' + a + '?request_id=' + randomUUID()))
  assert.deepEqual((await data(await admin.get(canvasPath))).projects, { [b]: b })
  assert.deepEqual(await (await admin.get(canvasPath + '/download')).body(), buffer)

  const unverified = await upload('unknown')
  const uncertain = files + '/' + unverified.id
  await data(await admin.patch(uncertain, { data: { usage: { project_id: a, usage_kind: 'directing_take', source_ref: run } } }))
  assert.equal((await member.delete(uncertain + '/projects/' + a + '?request_id=' + randomUUID())).status(), 409)
  await data(await admin.put(remove + '?request_id=' + randomUUID()))
  await data(await admin.put(path + '/projects/' + b + '?request_id=' + randomUUID()))
  const scenes = studio + '/entities/scene'
  const references = [{ file_id: image.id, role: 'design' }]
  for (const id of [a, b]) await data(await admin.post(scenes, { data: { id, project_id: id, name: 'scene-' + id, references } }))
  assert.equal((await member.delete(remove + '?request_id=' + randomUUID())).status(), 409)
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
    await layout.goto(web + '/projects/' + a + '?tab=files')
    const zh = locale === 'zh-CN'
    const open = layout.getByRole('button', { name: (zh ? '预览' : 'Preview ') + image.name })
    const modal = layout.getByRole('dialog')
    const confirm = modal.getByRole('button', { name: zh ? '确认移除' : 'Confirm removal' })
    for (const [width, height] of sizes) {
      await layout.setViewportSize({ width, height })
      if (width < 768) await open.tap()
      else await open.click()
      await modal.getByRole('button', { name: zh ? '从项目移除' : 'Remove from project' }).click()
      await modal.getByText(zh ? /可能失去/ : /may lose access/).waitFor()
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
  await page.goto(web + '/projects/' + a + '?tab=files')
  const preview = page.getByRole('button', { name: '预览' + image.name })
  await preview.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(new RegExp('scene-' + a)).waitFor()
  assert.ok(!(await dialog.innerText()).includes(b))
  const start = dialog.getByRole('button', { name: '从项目移除', exact: true })
  await start.click()
  await dialog.getByText(/可能失去/).waitFor()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  assert.deepEqual((await data(await admin.get(path))).projects, { [a]: a, [b]: b })
  await start.press('Enter')
  const confirm = dialog.getByRole('button', { name: '确认移除' })
  await grant('read', 'none')
  await confirm.click()
  await dialog.getByText(/移除被拒/).waitFor()
  await dialog.getByText(/无权访问此项目/).waitFor()
  assert.ok(await confirm.isDisabled())
  await page.keyboard.press('Escape')
  await grant('operate', 'none')
  // 同时断开提交和回执查询，不能把未知结果误报为拒绝或成功。
  const offline = url => url.pathname === remove
  await page.route(offline, route => route.abort())
  await preview.click()
  await start.click()
  await confirm.click()
  await dialog.getByText(/未能确认移除结果/).waitFor()
  assert.ok(await confirm.isDisabled())
  await page.unroute(offline)
  await page.keyboard.press('Escape')
  assert.deepEqual((await data(await admin.get(path))).projects, { [a]: a, [b]: b })
  await preview.click()
  await start.click()
  await confirm.click()
  await dialog.getByText(/仍有使用或保护尚未核清/).waitFor()
  assert.ok(!(await dialog.innerText()).includes(b))
  await data(await admin.patch(scenes + '/' + a, { data: { references: [] } }))
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByRole('button', { name: '预览' + unverified.name }).waitFor()
  assert.equal(await preview.count(), 0)
  const retained = await data(await admin.get(path))
  assert.deepEqual(retained.projects, { [b]: b })
  assert.deepEqual(retained.asset_locations.map(location => location.asset_id), [b])
  assert.equal((await member.get(path)).status(), 404)
  await grant('none', 'read')
  await page.goto(web + '/projects/' + b + '?tab=files')
  await preview.click()
  await dialog.getByText(new RegExp('scene-' + b)).waitFor()
  assert.equal(await start.count(), 0)
  assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  await retryRefresh(false)
  for (let i = 0; i < 24; i++) await upload('-page-' + i)
  await retryRefresh(true)
} finally {
  await browser.close()
  await member.dispose()
  await admin.dispose()
}
