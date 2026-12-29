import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

export async function checkMixedActors({ upstream, received, page, send, read, studio, controls, target, detail, role, button, output, writes }) {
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
  let last
  const save = async name => {
    const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/' + detail.id))
    await button(name).click()
    const result = await saving
    assert.ok(result.ok(), await result.text())
    last = result.request()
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
  await dialog.getByLabel('带入方案形象').check()
  await dialog.getByLabel('共同描述').fill('蓝色工装')
  await page.screenshot({ path: output + '/review.png' })
  const retained = await save('保留此图用于当前选角')
  assert.equal(retained.look_retained, true)
  assert.ok(retained.look_id)
  const snapshot = await read(target)
  assert.equal(snapshot.shared_looks.find(row => row.id === retained.look_id).description, '蓝色工装')
  if (upstream) {
    const { checkUpstream } = await import('./plan-upstream.mjs')
    return checkUpstream({ ...upstream, received, page, button, send, read, controls, target, studio, actor: next })
  }
  if (received) {
    await button('编辑摄影方向').click()
    await button('打开方案助手').click()
    await page.getByLabel('@专业与场次').selectOption('camera:s1', { timeout: 4000 })
    await page.getByLabel('@角色与造型').selectOption({ index: 1 })
    assert.match(await page.getByLabel('@角色与造型').locator('option:checked').innerText(), /护士.*p1.*i1.*工装/)
    await button('下一页').last().click()
    assert.match(await page.getByLabel('@角色与造型').locator('option:checked').innerText(), /护士.*i1/)
    await button('上一页').last().click()
    await page.getByLabel('给方案助手发消息').fill('看位置摘要')
    await button('发送消息').click()
    await page.getByText('只核对选中动作。').waitFor()
    assert.equal(received.length, 2)
    for (const message of received.splice(0)) {
      assert.match(message, /仅本位置摘要/)
      assert.doesNotMatch(message, /护士递水|蓝色工装|林雨|江涛|护士离开|护士回头|青年林渡/)
    }
    await page.getByLabel('读取本次造型详情').check()
    await page.getByLabel('给方案助手发消息').fill('核对出镜位置')
    const post = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
    await button('发送消息').click()
    const response = await post
    assert.ok(response.ok(), await response.text())
    await page.getByText('只核对选中动作。').nth(1).waitFor()
    assert.equal(received.length, 2)
    for (const message of received) {
      for (const value of ['护士递水', '蓝色工装', '林雨', '江涛', retained.look_photo.look_image_id]) assert.ok(message.includes(value), value)
      assert.doesNotMatch(message, /护士离开|护士回头|阿武|晚宴|青年林渡/)
      for (const image of images) {
        if (image.id !== retained.look_photo.look_image_id) assert.ok(!message.includes(image.id))
      }
      assert.ok(!message.includes(retained.look_photo.file_id))
    }
    const [summary, turn] = await read(target + '/assistant')
    assert.match(summary.label, /正文未读/)
    assert.match(turn.label, /已读正文/)
    assert.doesNotMatch(JSON.stringify(turn), /阿武|晚宴|青年林渡/)
    assert.doesNotMatch(await page.getByRole('log').last().innerText(), /阿武|晚宴|青年林渡/)
    for (const [change, status] of [
      [{ revision: snapshot.revision - 1 }, 409],
      [{ role_reference: { ...turn.command.role_reference, participant_id: 'p5' } }, 409],
      [{ role_reference: { ...turn.command.role_reference, file_id: 'other' } }, 422],
    ]) {
      const denied = await page.request.post(target + '/assistant', {
        data: { ...turn.command, request_id: crypto.randomUUID(), ...change },
      })
      assert.equal(denied.status(), status, await denied.text())
    }
    assert.equal(received.length, 2)
    await page.getByLabel('@专业与场次').selectOption('art:s1')
    await page.getByLabel('@角色与造型').selectOption({ index: 2 })
    await page.getByLabel('读取本次造型详情').check()
    await page.getByLabel('给方案助手发消息').fill('另一个位置')
    await button('发送消息').click()
    await page.getByText('只核对选中动作。').nth(2).waitFor()
    assert.equal(received.length, 4)
    for (const message of received.slice(2)) {
      assert.match(message, /美术/)
      assert.match(message, /护士离开/)
      assert.doesNotMatch(message, /护士递水|蓝色工装|林雨|只核对选中动作/)
    }
    const pending = await page.request.post(target + '/assistant', { data: {
      ...turn.command, request_id: crypto.randomUUID(), role_reference: { participant_id: 'p4', item_id: 'i2', details: true },
    } })
    assert.equal(pending.status(), 409)
    const visible = [summary]
    for (const [participant_id, item_id, name, absent] of [
      ['p2', 'i1', '青年林渡', '护士离开'], ['p4', 'i2', '林渡', '护士递水'],
    ]) {
      const other = await send(target + '/assistant', { ...turn.command, request_id: crypto.randomUUID(),
        role_reference: { participant_id, item_id, details: participant_id === 'p2' } })
      if (!other.command.role_reference.details) visible.push(other)
      assert.ok(other.label.includes('@' + name + ' · ' + participant_id))
      for (const message of received.slice(-2)) {
        assert.ok(message.includes(participant_id))
        assert.ok(!message.includes(absent))
        assert.doesNotMatch(message, /林雨|江涛|蓝色工装|只核对选中动作/)
      }
    }
    assert.equal(received.length, 8)
    await send(controls, { denied_production_project: 'canvas-project' })
    for (const request_id of [turn.command.request_id, crypto.randomUUID()]) {
      const denied = await page.request.post(target + '/assistant', { data: { ...turn.command, request_id } })
      assert.equal(denied.status(), 403, await denied.text())
    }
    assert.deepEqual(await read(target + '/assistant'), visible)
    assert.equal(received.length, 8)
    await send(controls, { denied_production_project: '' })
    assert.ok(turn.skills.some(skill => skill.id === 'shot-staging'))
    assert.deepEqual(await read(target), snapshot)
    return
  }
  const body = last.postDataJSON()
  const headers = { 'X-Storyboard-Window': last.headers()['x-storyboard-window'] }
  const { retain, photo, ...location } = body.look_photo
  delete location.bring
  for (const [choice, status] of [
    [{ photo, retain: { ...retain, actual_actor_id: third.id } }, 409],
    [{ photo, retain: { ...retain, cast_actor_id: third.id } }, 409],
    [{ photo: null, retain }, 422],
  ]) {
    const result = await page.request.put(target, { headers, data: { ...body, revision: snapshot.revision,
      look_photo: { ...location, ...choice } } })
    assert.equal(result.status(), status, await result.text())
    assert.deepEqual(await read(target), snapshot)
  }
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
  await page.waitForTimeout(650) // 等待弹窗入场动画完成后核对实际布局。
  await page.screenshot({ path: output + '/narrow.png' })
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight))
  await close()
  assert.deepEqual((await cast(null)).look_photo, original.look_photo)
  await reopen()
  assert.equal(await dialog.getByText('选角差异', { exact: true }).count(), 0)
  assert.ok(await radio(old).isChecked())
  await close()
  await button('本场与动作选角').first().click()
  const local = page.getByRole('dialog', { name: '本场与动作选角' })
  await local.getByRole('radio', { name: '本次动作选角' }).check()
  await local.getByRole('radio', { name: /阿武/ }).check()
  assert.equal((await save('确认局部选角')).action_cast.actor_id, third.id)
  await reopen()
  await dialog.getByText('选角差异', { exact: true }).waitFor()
  await radio(next).check()
  assert.equal((await save('保留此图用于当前选角')).look_actor.id, next.id)
  await reopen()
  await radio(old).check()
  await dialog.getByText('选角差异', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '前往重制' }).click()
  await page.getByRole('button', { name: '在原套试做', exact: true }).click()
  await page.locator('.asset-generation-fields').getByText('本次出镜演员 · 阿武 · ' + third.id, { exact: true }).waitFor()
  await page.waitForTimeout(600)
  await page.screenshot({ path: output + '/remake.png' })
  assert.deepEqual(await read(url), looks)
  const after = await send(controls)
  writeFileSync(output + '/after.json', JSON.stringify(after))
  for (const key of ['analysis_calls', 'calls', 'check_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
}
