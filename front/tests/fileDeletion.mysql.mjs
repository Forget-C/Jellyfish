// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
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
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
async function upload(name) {
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { file } }))
}
const browser = await chromium.launch()
const reread = await request.newContext({ baseURL })
async function verifyDeleted(url) {
  // Allow the real Worker a full 30-second cleanup cycle plus scheduling time.
  for (let attempt = 0; attempt < 90; attempt++) {
    const detail = await data(await reread.get(url))
    if (detail.deletion_status === 'deleted') {
      assert.deepEqual(detail.projects, {})
      assert.equal((await reread.get(url + '/download')).status(), 410)
      return
    }
    assert.equal(detail.deletion_status, 'pending')
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  assert.fail('Worker did not complete deletion: ' + url)
}
let provider
try {
  provider = await createImageProvider(admin)
  const image = await upload('ordinary')
  const path = files + '/' + image.id
  console.log(run, image.id)
  const detail = await data(await admin.get(path))
  assert.equal(detail.can_request_deletion, true)
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const retained = await data(await admin.post(files + '/upload', {
    multipart: { project_id: a, file: { name: run + '.png', mimeType: 'image/png', buffer } },
  }))
  const orphan = files + '/' + retained.id
  assert.equal((await data(await admin.get(orphan))).deletion_project_id, a)
  assert.equal((await admin.delete(orphan)).status(), 409)
  assert.equal((await admin.delete(orphan + '?project_id=' + b)).status(), 409)
  const projectPath = orphan + '?project_id=' + a
  const pageA = await browser.newPage({ locale: 'zh-CN' })
  pageA.setDefaultTimeout(10000)
  await pageA.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await pageA.goto(web + '/projects/' + a + '?tab=files')
  const openA = pageA.getByRole('button', { name: '预览' + retained.name })
  const modalA = pageA.getByRole('dialog')
  const deleteA = modalA.getByRole('button', { name: '删除文件', exact: true })
  await openA.click()
  await deleteA.press('Enter')
  await modalA.getByText(/项目归属.*不可恢复/).waitFor()
  await modalA.getByText(/保留文件记录/).waitFor()
  await modalA.getByRole('button', { name: /取\s*消/ }).press('Enter')
  await deleteA.and(pageA.locator(':focus')).waitFor()
  assert.deepEqual(await (await admin.get(orphan + '/download')).body(), buffer)
  await pageA.setViewportSize({ width: 390, height: 844 })
  await pageA.reload()
  await openA.click()
  await deleteA.click()
  assert.ok(await modalA.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  const membershipB = orphan + '/projects/' + b + '?request_id='
  await data(await admin.put(membershipB + randomUUID()))
  await modalA.getByRole('button', { name: '确认删除' }).click()
  await modalA.getByText(/请重新核对文件归属和使用/).waitFor()
  assert.equal((await admin.delete(projectPath)).status(), 409)
  assert.equal((await admin.delete(orphan)).status(), 409)
  for (const permission of ['read', 'operate', 'none']) {
    await grant(permission, 'none')
    const result = await member.delete(projectPath)
    assert.equal(result.status(), 403)
    assert.ok(!(await result.text()).includes(b))
  }
  assert.deepEqual((await data(await admin.get(orphan))).projects, { [a]: a, [b]: b })
  await pageA.reload()
  await openA.click()
  await modalA.getByRole('button', { name: '从项目移除' }).click()
  await modalA.getByText(/保留原件/).waitFor()
  assert.equal(await deleteA.count(), 0)
  const shared = await upload('-shared')
  const sharedPath = files + '/' + shared.id
  const singleMembership = sharedPath + '/projects/' + a + '?request_id='
  await data(await admin.put(singleMembership + randomUUID()))
  await pageA.reload()
  await pageA.getByRole('button', { name: '预览' + shared.name }).click()
  await deleteA.click()
  await data(await reread.delete(singleMembership + randomUUID()))
  await data(await reread.put(singleMembership + randomUUID()))
  await modalA.getByRole('button', { name: '确认删除' }).click()
  await modalA.getByText(/请重新核对文件归属和使用/).waitFor()
  assert.equal((await reread.delete(sharedPath + '?project_id=' + a)).status(), 409)
  assert.deepEqual((await data(await reread.get(sharedPath))).projects, { [a]: a })
  assert.deepEqual(await (await reread.get(sharedPath + '/download')).body(), buffer)
  await data(await admin.put(sharedPath + '/projects/' + b + '?request_id=' + randomUUID()))
  await pageA.reload()
  await pageA.getByRole('button', { name: '预览' + shared.name }).click()
  const [global] = await Promise.all([
    pageA.waitForEvent('popup'), modalA.getByRole('link', { name: '可在全局文件管理核对删除' }).click(),
  ])
  global.setDefaultTimeout(12000)
  const review = global.getByRole('dialog')
  const begin = review.getByRole('button', { name: '删除文件', exact: true })
  await begin.waitFor()
  await global.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  const globalTrigger = global.locator('[data-file-id="' + shared.id + '"] .file-preview-trigger')
  await globalTrigger.and(global.locator(':focus')).waitFor()
  // 让真实详情响应落后于手动打开另一原件，核对旧深链接不能劫持新选择。
  const delayed = await browser.newPage({ locale: 'zh-CN' })
  await delayed.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  const gate = Promise.withResolvers()
  const ready = Promise.withResolvers()
  await delayed.route(baseURL + sharedPath, async route => {
    const response = await route.fetch()
    ready.resolve()
    await gate.promise
    await route.fulfill({ response })
  })
  await delayed.goto(global.url())
  await ready.promise
  const manual = delayed.locator('[data-file-id="' + retained.id + '"] .file-preview-trigger')
  await manual.click()
  await delayed.getByText('#' + retained.id, { exact: true }).waitFor()
  gate.resolve()
  await delayed.waitForLoadState('networkidle')
  await delayed.getByText('#' + retained.id, { exact: true }).waitFor()
  await delayed.close()
  await global.bringToFront()
  await globalTrigger.press('Enter')
  await begin.click()
  await review.getByText('删除文件 · ' + shared.name + ' · #' + shared.id).waitFor()
  const deletion = review.locator('section').filter({ hasText: '删除文件 · ' + shared.name })
  for (const id of [a, b]) await deletion.getByText(id + ' · #' + id, { exact: true }).waitFor()
  await review.getByText(/永久删除.*不可恢复/).waitFor()
  await review.getByText(/保留文件记录/).waitFor()
  await review.getByRole('button', { name: /取\s*消/ }).click()
  const cancelled = await data(await reread.get(sharedPath))
  assert.deepEqual(cancelled.projects, { [a]: a, [b]: b })
  assert.equal(cancelled.deletion_status, null)
  assert.equal(cancelled.usage_status, 'unused')
  assert.deepEqual(await (await reread.get(sharedPath + '/download')).body(), buffer)
  const query = '?confirmed_project_ids=' + a + '&confirmed_project_ids=' + b + '&confirmed_revision=' + cancelled.deletion_revision
  await grant('operate', 'operate')
  assert.equal((await member.delete(sharedPath + query)).status(), 403)
  await begin.click()
  const joined = sharedPath + '/projects/' + b + '?request_id='
  await data(await reread.delete(joined + randomUUID()))
  await data(await reread.put(joined + randomUUID()))
  await review.getByRole('button', { name: '确认删除' }).click()
  await review.getByText(/请重新核对文件归属和使用/).waitFor()
  const renewed = await data(await reread.get(sharedPath))
  assert.notEqual(renewed.deletion_revision, cancelled.deletion_revision)
  assert.deepEqual(renewed.projects, cancelled.projects)
  assert.equal(renewed.deletion_status, null)
  assert.deepEqual(await (await reread.get(sharedPath + '/download')).body(), buffer)
  await global.reload()
  await begin.click()
  await review.getByRole('button', { name: '确认删除' }).click()
  await global.getByText(/删除申请已受理/).waitFor()
  const replay = sharedPath + query.replace(cancelled.deletion_revision, renewed.deletion_revision)
  assert.equal((await reread.delete(replay)).status(), 409)
  await verifyDeleted(sharedPath)
  assert.equal((await reread.delete(replay)).status(), 409)
  assert.equal((await data(await reread.get(sharedPath))).deletion_status, 'deleted')
  assert.deepEqual(await (await reread.get(orphan + '/download')).body(), buffer)
  assert.deepEqual((await data(await reread.get(orphan))).projects, { [a]: a, [b]: b })
  console.log('shared deletion', shared.id)
  await global.close()
  await data(await admin.delete(membershipB + randomUUID()))
  await pageA.reload()
  await openA.click()
  await deleteA.click()
  await data(await admin.post(studio + '/entities/scene', {
    data: { id: a, name: 'scene-' + a, project_id: a, references: [{ file_id: retained.id, role: 'design' }] },
  }))
  await modalA.getByRole('button', { name: '确认删除' }).click()
  await modalA.getByText(/请重新核对文件归属和使用/).waitFor()
  assert.deepEqual((await data(await admin.get(orphan))).projects, { [a]: a })
  await data(await admin.patch(studio + '/entities/scene/' + a, { data: { references: [] } }))
  const disposable = await data(await admin.post(files + '/upload', {
    multipart: { project_id: a, file: { name: run + '-discard.png', mimeType: 'image/png', buffer } },
  }))
  console.log('project deletion', disposable.id)
  await pageA.reload()
  const discard = pageA.getByRole('button', { name: '预览' + disposable.name })
  await discard.click()
  await deleteA.click()
  await modalA.getByRole('button', { name: '确认删除' }).click()
  await pageA.getByText(/删除申请已受理/).waitFor()
  await pageA.reload()
  await openA.waitFor()
  assert.equal(await discard.count(), 0)
  assert.equal((await admin.get(files + '/' + disposable.id + '/download')).status(), 410)
  await verifyDeleted(files + '/' + disposable.id)
  await pageA.close()
  await data(await admin.delete(studio + '/projects/' + a))
  assert.equal((await data(await admin.get(orphan))).usage_status, 'unknown')
  assert.equal((await admin.delete(orphan)).status(), 409)
  assert.deepEqual(await (await admin.get(orphan + '/download')).body(), buffer)
  // 后补的归属再移除，不能被当作原上传的来源证明。
  await data(await admin.put(orphan + '/projects/' + b + '?request_id=' + randomUUID()))
  assert.equal((await admin.delete(orphan + '?project_id=' + b)).status(), 409)
  await data(await admin.delete(orphan + '/projects/' + b + '?request_id=' + randomUUID()))
  assert.equal((await admin.delete(orphan)).status(), 409)
  const released = await data(await admin.post(files + '/upload', {
    multipart: { project_id: b, file: { name: run + '-released.png', mimeType: 'image/png', buffer } },
  }))
  const releasedPath = files + '/' + released.id
  await data(await admin.delete(releasedPath + '/projects/' + b + '?request_id=' + randomUUID()))
  assert.equal((await data(await admin.get(releasedPath))).can_request_deletion, true)
  assert.equal((await data(await admin.get(files + '?usage_status=unused&q=' + run))).pagination.total, 2)
  const project = await data(await admin.patch(studio + '/projects/' + b, { data: { cover_file_id: released.id } }))
  assert.notEqual(project.cover_file_id, released.id)
  const cover = files + '/' + project.cover_file_id
  assert.equal((await admin.delete(cover)).status(), 409)
  assert.deepEqual(await (await admin.get(cover + '/download')).body(), buffer)
  for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
    const layout = await browser.newPage({ locale, hasTouch: true })
    layout.setDefaultTimeout(12000)
    await layout.addInitScript(({ url, locale, theme }) => {
      window.__ENV = { BACKEND_URL: url }
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { url: baseURL, locale, theme })
    await layout.goto(web + '/files')
    const zh = locale === 'zh-CN'
    const open = layout.getByRole('button', { name: (zh ? '预览' : 'Preview ') + image.name })
    const modal = layout.getByRole('dialog')
    const action = modal.getByRole('button', { name: zh ? '删除文件' : 'Delete file', exact: true })
    for (const width of [1440, 390]) {
      await layout.setViewportSize({ width, height: 844 })
      await open.tap()
      await action.press('Enter')
      await modal.getByText(zh ? /不可恢复/ : /cannot be undone/).waitFor()
      await modal.getByRole('button', { name: zh ? '确认删除' : 'Confirm deletion' }).click({ trial: true })
      assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await modal.getByRole('button', { name: zh ? /取\s*消/ : 'Cancel' }).press('Enter')
      await action.and(layout.locator(':focus')).waitFor()
      await layout.keyboard.press('Escape')
      await modal.waitFor({ state: 'hidden' })
    }
    await layout.close()
    console.log(locale, theme, 'desktop + narrow')
  }
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(12000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await page.goto(web + '/files')
  const preview = page.getByRole('button', { name: '预览' + image.name, exact: true })
  const dialog = page.getByRole('dialog')
  const start = dialog.getByRole('button', { name: '删除文件', exact: true })
  const confirm = dialog.getByRole('button', { name: '确认删除' })
  await preview.click()
  await start.click()
  await dialog.getByText(/无项目归属.*不可恢复/).waitFor()
  await dialog.getByText('#' + image.id, { exact: true }).first().waitFor()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await preview.click()
  await start.click()
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  await data(await admin.put(path + '/projects/' + b + '?request_id=' + randomUUID()))
  await confirm.click()
  await dialog.getByText(/请重新核对文件归属和使用/).waitFor()
  await data(await admin.post(studio + '/entities/scene', {
    data: { id: b, name: 'scene-' + b, project_id: b, references: [{ file_id: image.id, role: 'design' }] },
  }))
  assert.equal((await admin.delete(path)).status(), 409)
  for (const permission of ['read', 'operate']) {
    await grant('none', permission)
    assert.equal((await data(await member.get(path))).can_request_deletion, false)
    const denied = await member.delete(path)
    assert.equal(denied.status(), 403)
    assert.ok(!(await denied.text()).includes(b))
    assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  }
  await data(await admin.patch(studio + '/entities/scene/' + b, { data: { references: [] } }))
  await data(await admin.delete(path + '/projects/' + b + '?request_id=' + randomUUID()))
  await page.reload()
  await preview.click()
  await start.click()
  await confirm.click()
  await page.getByText(/删除申请已受理/).waitFor()
  await page.reload()
  await page.getByText(retained.name, { exact: true }).first().waitFor()
  assert.equal(await preview.count(), 0)
  assert.equal((await admin.get(path + '/download')).status(), 410)
  await verifyDeleted(path)
  assert.deepEqual(provider.calls, [])
  console.log('model requests', provider.calls.length)
} finally {
  provider?.close()
  await reread.dispose()
  await browser.close()
  await member.dispose()
  await admin.dispose()
}
