import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

export async function checkMixedActors({ page, send, read, studio, controls, target, detail, role, button, output, writes }) {
  const url = studio + '/entities/character/' + role + '/looks'
  const before = await send(controls)
  writeFileSync(output + '/before.json', JSON.stringify(before))
  const create = name => send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: 'canvas-project', name })
  const old = await create('林雨')
  const next = await create('江涛')
  const third = await create('阿武')
  async function add(color, actor) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(url + '/uploads', {
      multipart: { file: { name: color + '.png', mimeType: 'image/png', buffer } },
    })
    assert.ok(response.ok(), await response.text())
    return { upload_id: (await response.json()).data, view_angle: 'RIGHT', actual_actor_id: actor?.id }
  }
  const batch = (name, images) => send(url + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
  const mixed = await batch('工装', [await add('red', old), await add('green', next), await add('blue')])
  await batch('便装', [await add('cyan', old)])
  await batch('晚宴', [await add('yellow', next), await add('pink')])
  await batch('制服', [await add('orange')])
  const looks = await read(url)
  writeFileSync(output + '/looks.json', JSON.stringify(looks))
  const images = looks.find(l => l.id === mixed.id).images
  assert.deepEqual(images.map(i => i.actual_actor?.id).sort(), [old.id, next.id, undefined].sort())
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const open = async () => {
    await button(/选用定妆照.*#1 护士/).first().click()
    await dialog.getByRole('radio', { name: /工装.*#1/ }).waitFor()
  }
  await open()
  const section = name => dialog.locator('section').filter({ has: page.getByText(name, { exact: true }) })
  await page.screenshot({ path: output + '/summary.png' })
  assert.match(await section('工装').innerText(), /整套演员 · (林雨 \/ 江涛|江涛 \/ 林雨).*多人.*部分未记录/s)
  assert.match(await section('便装').innerText(), /整套演员 · 林雨/)
  assert.match(await section('晚宴').innerText(), /整套演员 · 江涛.*部分未记录/s)
  assert.match(await section('制服').innerText(), /整套演员未记录/)
  for (const look of looks) {
    for (const [index, image] of look.images.entries()) {
      const tile = section(look.name).locator('figure').nth(index)
      assert.ok((await tile.innerText()).includes(image.actual_actor?.id ?? '实际演员未记录'))
    }
  }
  const radio = actor => dialog.getByRole('radio', { name: new RegExp('工装.*#' + (images.findIndex(i => i.actual_actor?.id === actor?.id) + 1)) })
  const save = async name => {
    const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/' + detail.id))
    await button(name).click()
    const result = await saving
    assert.ok(result.ok(), await result.text())
    const receipt = (await result.json()).data
    const fresh = await read(target)
    writeFileSync(output + '/' + receipt.revision + '.json', JSON.stringify({ receipt, fresh }))
    assert.deepEqual(fresh, receipt)
    return receipt.production_objects.flatMap(o => o.uses).find(u => u.item_id === 'i1' && u.participant_id === 'p1')
  }
  const cast = async actor => {
    await button('方案选角').first().click()
    const modal = page.getByRole('dialog', { name: '选择本项目演员' })
    await modal.getByRole('radio', { name: actor ? new RegExp(actor.id) : '解除选角' }).check()
    return save(actor ? '确认方案选角' : '确认解除选角')
  }
  const reopen = async () => {
    await button('返回画布列表').click()
    await button(detail.name).click()
    await open()
  }
  await radio(old).check()
  await dialog.getByLabel('参考用途').fill('递水')
  const original = await save('保存到本次出镜')
  assert.equal(original.look_actor.id, old.id)
  assert.deepEqual((await cast(old)).look_photo, original.look_photo)
  assert.deepEqual((await cast(next)).look_photo, original.look_photo)
  await reopen()
  await dialog.getByText('选角差异', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '重新选图' }).click()
  await radio(undefined).check()
  assert.equal(await dialog.getByText('选角差异', { exact: true }).count(), 0)
  await radio(old).check()
  await dialog.getByRole('button', { name: '前往重制' }).waitFor()
  await page.screenshot({ path: output + '/review.png' })
  const retained = await save('保留此图用于当前选角')
  assert.equal(retained.look_retained, true)
  assert.deepEqual(retained.look_photo, original.look_photo)
  await reopen()
  await dialog.getByText('已保留此图').waitFor()
  assert.equal(await dialog.getByText('选角差异', { exact: true }).count(), 0)
  const close = () => dialog.getByRole('button', { name: /取.*消/ }).click()
  await close()
  assert.deepEqual((await cast(third)).look_photo, original.look_photo)
  await page.setViewportSize({ width: 390, height: 844 })
  await reopen()
  await dialog.getByText('选角差异', { exact: true }).waitFor()
  await page.screenshot({ path: output + '/narrow.png' })
  await close()
  assert.deepEqual((await cast(null)).look_photo, original.look_photo)
  await reopen()
  assert.equal(await dialog.getByText('选角差异', { exact: true }).count(), 0)
  assert.ok(await radio(old).isChecked())
  assert.deepEqual(await read(url), looks)
  const after = await send(controls)
  writeFileSync(output + '/after.json', JSON.stringify(after))
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
}
