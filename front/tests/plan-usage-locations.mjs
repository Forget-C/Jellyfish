import assert from 'node:assert/strict'

export async function checkLocations({
  device, page, dialog, read, send, target, button, controls, before, second, third, studio, buffers, writes, output, base, detail,
}) {
  const files = await device()
  const file = image => studio + '/files/' + image.file_id
  async function inspect(image, purposes, step) {
    const info = await read(file(image))
    assert.deepEqual(info.plan_locations.map(row => row.purpose).sort(), [...purposes].sort())
    for (const row of info.plan_locations) {
      assert.equal(row.look_image_id, image.id)
      assert.equal(row.plan_id, detail.id)
      assert.equal(row.scene_id, 's1')
      assert.equal(row.participant_id, 'p1')
    }
    if (step === 'preview' || step === 'hidden' || step === 'remaining') {
      await files.goto(new URL('/projects/canvas-project?tab=files', page.url()).href)
    } else {
      await files.keyboard.press('Escape')
      await files.getByRole('dialog').waitFor({ state: 'hidden' })
    }
    await files.getByRole('button', { name: '预览' + info.name, exact: true }).click()
    const modal = files.getByRole('dialog')
    await modal.getByText(/资产与封面/).waitFor()
    await modal.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await modal.getByText(/资产与封面/).evaluate(el => el.scrollIntoView({ block: 'start' }))
    await files.screenshot({ path: output + '/' + step + '.png' })
    const links = modal.getByRole('link', { name: /拍摄方案/ })
    assert.equal(await links.count(), purposes.length)
    for (const purpose of purposes) {
      const link = links.filter({ hasText: purpose })
      assert.match(await link.innerText(), /右侧/)
      assert.ok((await link.innerText()).includes(image.id))
    }
    return links
  }
  await inspect(second, [], 'preview')
  await dialog.getByRole('radio', { name: /工装.*右侧.*#2/ }).check()
  await dialog.getByLabel('参考用途').fill('递水姿势')
  await inspect(second, [], 'pending')
  await dialog.getByRole('button', { name: /取.*消/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await read(target), detail)
  await inspect(second, [], 'cancel')
  async function save(index, number, purpose) {
    await button(/选用定妆照.*#1 护士/).nth(index).click()
    if (number) {
      await dialog.getByRole('radio', { name: new RegExp('工装.*右侧.*#' + number) }).check()
      await dialog.getByLabel('参考用途').fill(purpose)
    }
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT')
    await dialog.getByRole('button', { name: number ? '保存到本次出镜' : '解除引用' }).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const saved = (await response.json()).data
    assert.deepEqual(await read(target), saved)
    await dialog.waitFor({ state: 'hidden' })
    console.log(saved.id, saved.revision, purpose)
  }
  await save(0, 2, '递水姿势')
  await inspect(second, ['递水姿势'], 'saved')
  await save(1, 2, '离开姿势')
  await inspect(second, ['递水姿势', '离开姿势'], 'shared')
  await save(0, 3, '递水替换')
  await inspect(third, ['递水替换'], 'new')
  await inspect(second, ['离开姿势'], 'retained')
  const protectedMember = async () => {
    const result = await page.request.delete(base + '/images/' + second.id)
    assert.equal(result.status(), 409, await result.text())
    assert.deepEqual(await (await page.request.get(file(second) + '/download')).body(), buffers.get(second.id))
  }
  await protectedMember()
  await save(0)
  await inspect(third, [], 'released')
  await button('返回画布列表').click()
  const project = crypto.randomUUID()
  await send(studio + '/projects', { id: project, name: '独立项目', style: '真人都市' })
  const copied = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, file: { name: 'copy.png', mimeType: 'image/png', buffer: buffers.get(second.id) },
  } })
  assert.ok(copied.ok(), await copied.text())
  const copy = (await copied.json()).data
  assert.notEqual(copy.id, second.file_id)
  const otherDownload = studio + '/files/' + copy.id + '/download'
  assert.deepEqual(await (await page.request.get(otherDownload)).body(), buffers.get(second.id))
  const [{ chapter_id }] = (await read(file(second))).plan_locations
  await send(controls, { subject: ['default', 'limited'], denied_chapter: chapter_id, denied_projects: [project] })
  const hidden = await read(file(second))
  assert.deepEqual(hidden.plan_locations, [])
  assert.equal(hidden.usage_count, null)
  assert.equal(hidden.can_request_deletion, false)
  assert.ok([403, 404].includes((await page.request.get(otherDownload)).status()))
  await inspect(second, [], 'hidden')
  assert.ok(!JSON.stringify(hidden).includes(detail.id))
  assert.ok([403, 404].includes((await page.request.get(target)).status()))
  assert.ok([403, 404].includes((await page.request.get(studio + '/projects/' + project)).status()))
  await protectedMember()
  await send(controls, { subject: ['default', 'admin'] })
  const links = await inspect(second, ['离开姿势'], 'remaining')
  const [plan] = await Promise.all([files.waitForEvent('popup'), links.click()])
  const row = plan.locator('[aria-current="location"]')
  await plan.screenshot({ path: output + '/opening.png' })
  await row.waitFor({ timeout: 12000 })
  await plan.waitForTimeout(600) // 等待弹窗动画与图片布局稳定。
  assert.match(await row.innerText(), /第 1 场.*#1 护士.*护士离开/s)
  assert.match(await row.innerText(), /离开姿势/)
  assert.ok(await row.evaluate(el => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().top < innerHeight))
  await plan.screenshot({ path: output + '/located.png' })
  await plan.setViewportSize({ width: 390, height: 844 })
  await plan.reload()
  await row.waitFor({ timeout: 12000 })
  await plan.waitForTimeout(600)
  await plan.screenshot({ path: output + '/narrow.png' })
  assert.ok(await row.evaluate(el => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().top < innerHeight))
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
  console.log('located', chapter_id, second.id, second.file_id)
}
