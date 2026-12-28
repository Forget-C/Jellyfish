import { appendFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

export async function checkPrepareLook({ script, otherChapter, device, assignment, page, read, send, controls, target, detail, role, button, output, writes, character, original, studio }) {
  const retry = process.argv.includes('--retry-look')
  const record = (event, value) => appendFileSync(output + '/receipts.jsonl', JSON.stringify({ event, value }) + '\n')
  const mutations = []
  page.on('request', r => {
    if (r.method() !== 'GET' && /\/(looks|files)\b/.test(r.url())) mutations.push(r.url())
  })
  const url = character + '/' + role + '/looks'
  const capture = async name => {
    await page.waitForTimeout(500) // 仅截图时等待弹窗动画结束。
    await page.screenshot({ path: output + '/' + name + '.png' })
  }
  assert.equal(original.default_actor_id ?? null, null)
  const before = await send(controls)
  record('before', before)
  page.setDefaultTimeout(5000)
  const open = () => button(/选用定妆照.*#1 护士/).first().click()
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const action = name => dialog.getByRole('button', { name, exact: true })
  await open()
  await action('新建定妆照').click()
  assert.ok(await action('保存待制作套').isDisabled())
  await dialog.getByLabel('套名').fill('夜班')
  const created = page.waitForResponse(r => r.url().endsWith('/looks/prepare'))
  await action('保存待制作套').click()
  const empty = (await (await created).json()).data
  record('empty', empty)
  assert.equal(empty.name, '夜班')
  assert.equal(empty.character_id, role)
  assert.deepEqual(empty.images, [])
  assert.deepEqual(await read(url + '?include_pending=true'), [empty])
  assert.deepEqual(await read(url), [])
  await dialog.getByText('待制作', { exact: true }).waitFor()
  assert.ok(await action('保存到本次出镜').isDisabled())
  assert.deepEqual(await read(target), detail)
  if (retry) {
    await action(/取.*消/).click()
    const filter = page.getByLabel('按剧本场次筛选')
    await filter.selectOption('s2')
    assert.equal(await button(/选用定妆照.*护士/).count(), 0)
    assert.deepEqual(await read(target), detail)
    await filter.selectOption('s1')
    await open()
    await dialog.getByText('待制作', { exact: true }).waitFor()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await action('上传首图').click()
  const upload = page.getByRole('dialog', { name: /上传首图/ })
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=teal:s=64x96',
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  await upload.getByLabel('上传图片').setInputFiles([
    { name: 'night.png', mimeType: 'image/png', buffer },
    { name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('invalid') },
  ])
  await upload.getByText('上传失败', { exact: true }).waitFor()
  await upload.getByText('已上传，尚未应用').waitFor()
  assert.deepEqual(await read(url), [])
  await capture('partial')
  await upload.locator('fieldset').filter({ hasText: 'invalid.png' }).getByRole('button', { name: /移.*除/ }).click()
  const appended = page.waitForResponse(r => r.url().endsWith('/' + empty.id + '/uploads'))
  await upload.getByRole('button', { name: '保存定妆照' }).click()
  const look = (await (await appended).json()).data
  record('look', look)
  assert.equal(look.id, empty.id)
  assert.equal(look.images.length, 1)
  assert.deepEqual(await read(url), [look])
  assert.equal(look.images[0].actual_actor ?? null, null)
  assert.deepEqual(await read(target), detail)
  await dialog.getByRole('radio', { name: /夜班/ }).waitFor()
  assert.ok(await action('保存到本次出镜').isDisabled())
  const [image] = look.images
  const file = studio + '/files/' + image.file_id
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
  const select = async purpose => {
    await dialog.getByRole('radio', { name: /夜班/ }).check()
    await dialog.getByLabel('参考用途').fill(purpose)
  }
  await select('预览')
  await action(/取.*消/).click()
  await button('放弃修改').click()
  assert.deepEqual(await read(target), detail)
  const put = () => page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
  const projectView = async tab => {
    tab.on('pageerror', error => console.log(error))
    await tab.goto(new URL('/projects/canvas-project?tab=roles', page.url()).href)
    await tab.getByRole('button', { name: '护士', exact: true }).click()
    await tab.getByRole('button', { name: '定妆照', exact: true }).click().catch(async error => {
      await tab.screenshot({ path: output + '/blocked.png' })
      console.log(await tab.locator('body').innerText())
      throw error
    })
    await tab.getByText(/夜班/).first().waitFor()
    await tab.locator('img[src*="' + image.file_id + '"]').first().evaluate(img => img.decode())
  }
  const completed = [...mutations]
  if (retry) {
    await open()
    await select('旧确认')
    const { scene_character, ...base } = assignment
    assert.equal(scene_character.character_id, role)
    const latest = await send(target, { ...base, revision: detail.revision, name: '复核护士' }, 'PUT')
    record('latest', latest)
    const rejected = put()
    await action('保存到本次出镜').click()
    const response = await rejected
    record('rejected', await response.json())
    assert.equal(response.status(), 409)
    assert.deepEqual(await read(target), latest)
    assert.deepEqual(await read(url), [look])
    assert.deepEqual((await read(file)).plan_locations, [])
    await dialog.getByText(/项目定妆照已保存，本次出镜选用未确认/).waitFor()
    await capture('conflict')
    const project = await device({ viewport: { width: 1280, height: 860 } })
    await projectView(project)
    await project.screenshot({ path: output + '/cancel.png' })
    await action(/取.*消/).click()
    await button('放弃修改').click()
    await button('返回画布列表').click()
    await button(latest.name).click()
    await button(/选用定妆照.*#1 护士/).nth(1).click()
    assert.ok(!(await dialog.getByRole('radio', { name: /夜班/ }).isChecked()))
    await action(/取.*消/).click()
    assert.deepEqual(await read(target), latest)
  }
  const apply = async purpose => {
    await open()
    await select(purpose)
    await capture(purpose)
    const receipt = put()
    await action('保存到本次出镜').click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const saved = (await response.json()).data
    record('applied', saved)
    const reopened = await read(response.url())
    record('reopened', reopened)
    assert.deepEqual(reopened, saved)
    if (retry && saved.id === detail.id) {
      const body = response.request().postDataJSON()
      const invalid = await page.request.put(target, {
        headers: { 'X-Storyboard-Window': response.request().headers()['x-storyboard-window'] },
        data: { ...body, revision: saved.revision, look_photo: { ...body.look_photo, item_id: 'removed' } },
      })
      record('invalid', await invalid.json())
      assert.equal(invalid.status(), 422)
      assert.deepEqual(await read(target), saved)
      const locations = (await read(file)).plan_locations
      record('locations', locations)
      assert.equal(locations.length, 1)
      assert.deepEqual(locations[0], { ...locations[0], plan_id: saved.id, ...body.look_photo.photo,
        scene_id: 's1', participant_id: 'p1', item_id: 'i1' })
    }
    const used = saved.production_objects.flatMap(row => row.uses).filter(row => row.look_photo)
    assert.deepEqual(used.map(row => [row.scene_id, row.participant_id, row.item_id, row.look_photo]), [
      ['s1', 'p1', 'i1', { character_id: role, look_id: empty.id, look_image_id: image.id, file_id: image.file_id, purpose, order: 1 }],
    ])
    return saved
  }
  const first = await apply('递水立绘')
  if (otherChapter) {
    const busy = await read(target + '/discard-preview')
    record('editing', busy)
    assert.ok(busy.plan.editor)
    const rejected = await page.request.fetch(target + '?token=' + busy.token, { method: 'DELETE' })
    assert.equal(rejected.status(), 409)
    assert.deepEqual(await read(target), first)
  }
  if (otherChapter) {
    const released = page.waitForResponse(r => r.url().endsWith('/' + first.id + '/editor') && r.request().postDataJSON().action === 'release')
    await button('返回画布列表').click()
    assert.ok((await released).ok())
  } else {
    await button('返回画布列表').click()
    await button(first.name).click()
    await page.getByText(/递水立绘/).first().waitFor({ state: 'attached' })
    await button('返回画布列表').click()
  }
  await page.setViewportSize({ width: 1280, height: 860 })
  if (otherChapter) {
    const other = new URL(page.url())
    other.searchParams.set('canvases', otherChapter.id)
    await page.goto(other.href)
  }
  await button('新建拍摄方案').click()
  await button('保存方案').waitFor()
  const draft = put()
  await button('保存方案').click()
  assert.ok((await draft).ok())
  await button(/选用制作角色.*#1 护士/).first().click()
  await page.getByText('急诊服', { exact: true }).click()
  const modal = page.getByRole('dialog').filter({ has: page.getByPlaceholder('搜索制作角色') })
  await modal.getByRole('radio', { name: /护士.*急诊服/ }).check()
  const assigned = put()
  await button('本场选用').click()
  assert.ok((await assigned).ok())
  const second = await apply('夜班参考')
  assert.notEqual(first.id, second.id)
  assert.deepEqual(await read(target), first)
  assert.deepEqual((await read(file)).plan_locations.map(row => row.plan_id).sort(), [first.id, second.id].sort())
  assert.equal((await read(character + '/' + role)).default_actor_id ?? null, null)
  if (process.argv.includes('--exit-look')) {
    const { checkExitLook } = await import('./plan-exit-look.mjs')
    await checkExitLook({ script, first, second, page, button, read, send, target, file, look, url, buffer,
      projectView, put, capture, select, action })
  }
  if (otherChapter) {
    const { discardSource } = await import('./plan-discard-look.mjs')
    await discardSource({ page, read, target, first, second, file, capture, button, record })
    assert.deepEqual(await read(url), [look])
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
    const project = await device({ viewport: { width: 1280, height: 860 } })
    await projectView(project)
    await project.screenshot({ path: output + '/retained.png' })
    await open()
    const release = put()
    await action('解除引用').click()
    const removed = await release
    assert.ok(removed.ok(), await removed.text())
    assert.deepEqual(await read(removed.url()), (await removed.json()).data)
    assert.deepEqual((await read(file)).plan_locations, [])
    assert.equal((await apply('跨章重选')).id, second.id)
    assert.deepEqual((await read(file)).plan_locations.map(row => row.plan_id), [second.id])
  }
  await projectView(page)
  record('file', await read(file))
  record('mutations', mutations)
  assert.deepEqual(mutations, completed)
  await capture('project')
  assert.deepEqual(await read(url), [look])
  const after = await send(controls)
  record('after', after)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
  console.log(first.id, second.id, role, look.id, image)
}
