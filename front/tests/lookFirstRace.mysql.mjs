import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 's05a4_t47-', port: 25472, apiPort: 25473,
})
try {
  const clients = await Promise.all([device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } }), device()])
  const [page, peer] = clients
  const controls = api + '/test/runtime-controls'
  const requests = clients.map(client => storyboardRequests(client, controls).send)
  const [send, read] = requests
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '短发',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  const files = new Map()
  const upload = async view_angle => {
    const index = files.size
    await page.setContent('<body style="background:hsl(' + index * 40 + ' 90% 60%)">' + index)
    const file = { name: index + '.png', mimeType: 'image/png',
      buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } }) }
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), 200, await response.text())
    const upload_id = (await response.json()).data
    files.set(upload_id, file)
    return { upload_id, view_angle }
  }
  const download = async image => (await peer.request.get(studio + '/files/' + image.file_id + '/download')).body()
  const prepare = name => send(url + '/prepare', { name, request_id: crypto.randomUUID() })
  const lookup = async id => (await read(url)).find(row => row.id === id)
  const report = event => process.stdout.write(JSON.stringify(event) + '\n')
  for (const angle of ['FRONT', 'LEFT']) {
    for (const reverse of [false, true]) {
      const empty = await prepare(angle + reverse)
      const target = url + '/' + empty.id
      const inputs = [await upload('FRONT'), await upload(angle)]
      if (reverse) inputs.reverse()
      const receipts = await Promise.all(inputs.map((input, i) =>
        requests[i](target + '/uploads', { images: [input] })))
      report({ receipts })
      assert.deepEqual(receipts.map(r => r.images.length).sort(), [1, 2])
      const first = receipts.find(r => r.images.length === 1).images[0]
      const reopened = await lookup(empty.id)
      assert.deepEqual(reopened.images.map(i => i.id).sort(), inputs.map(i => i.upload_id).sort())
      assert.deepEqual(reopened.images.filter(i => i.is_primary).map(i => i.id), [first.id])
      assert.deepEqual(reopened.images.filter(i => i.is_view_default).map(i => i.id).sort(),
        angle === 'FRONT' ? [first.id] : inputs.map(i => i.upload_id).sort())
      for (const image of reopened.images) {
        const file = await read(studio + '/files/' + image.file_id)
        assert.ok(file.asset_locations.some(row => row.look_image_id === image.id))
        assert.deepEqual(await download(image), files.get(image.id).buffer)
      }
      if (angle !== 'FRONT') continue
      const spare = reopened.images.find(i => i.id !== first.id)
      const member = target + '/images/' + spare.id
      const stale = { expected_angle: 'FRONT', expected_image_id: first.id }
      const select = member + '/selection/view-default'
      const correct = { expected_angle: 'FRONT', view_angle: 'LEFT',
        previous_default_id: first.id, destination_default_id: null }
      const status = async (path, data, expected) => {
        const result = await peer.request.put(path, { data })
        report({ path, data, status: result.status() })
        assert.equal(result.status(), expected, await result.text())
      }
      await status(target + '/images/' + first.id + '/selection/primary', {}, 422)
      await status(select, { expected_angle: 'FRONT' }, 422)
      await status(select, { ...stale, expected_angle: 'HALF_BODY' }, 422)
      if (reverse) {
        await status(select, stale, 200)
        await status(member + '/angle', correct, 409)
        await status(select, stale, 409)
        await status(member + '/angle', { ...correct, previous_default_id: spare.id }, 200)
      } else {
        await send(member + '/angle', correct, 'PUT')
      }
      await status(select, { expected_angle: 'FRONT', expected_image_id: spare.id }, 409)
      const moved = await lookup(empty.id)
      assert.deepEqual(moved.images.filter(i => i.is_primary).map(i => i.id), [first.id])
      assert.deepEqual(moved.images.filter(i => i.is_view_default).map(i => i.view_angle).sort(), ['FRONT', 'LEFT'])
      const chosen = { expected_angle: 'LEFT', expected_image_id: first.id }
      if (reverse) {
        await status(member + '/selection/primary', chosen, 200)
        await status(member + '/selection/primary', chosen, 409)
      }
      await send(member, undefined, 'DELETE')
      await status(member + '/selection/primary', chosen, 404)
      assert.deepEqual((await lookup(empty.id)).images, [first])
    }
  }
  const wait = async test => {
    for (let i = 0; i < 150; i++) {
      const value = await test()
      if (value) return value
      await page.waitForTimeout(150)
    }
    assert.fail('未等到受控端实收或公开交付')
  }
  const calls = async () => (await read(controls)).media_calls
  let count = 0
  for (const uploadFirst of [false, true]) {
    const look = await prepare(uploadFirst ? '雨夜' : '晴天')
    const target = url + '/' + look.id
    const input = await upload('FRONT')
    await send(controls, { media_hold: true })
    const job = await send(target + '/tasks', { request_id: crypto.randomUUID(),
      model_id: 'story-image-model', view_angle: 'FRONT' })
    count++
    await wait(async () => (await calls()).length === count)
    const append = () => read(target + '/uploads', { images: [input] })
    const first = uploadFirst && await append()
    // 在首图及追加交付的同一窗口持续读取，不能出现套别消失或任务已写入但缺少成员。
    const poll = async () => {
      for (let n = 0; n < 100; n++) {
        const current = (await read(url + '?include_pending=true')).find(i => i.id === look.id)
        assert.ok(current, '交付期间套别消失 ' + look.id)
        const task = current.tasks.find(item => item.task_id === job.task_id)
        if (task.delivery_status === 'published') {
          assert.equal(task.status, 'succeeded')
          assert.ok(current.images.some(image => image.file_id === task.generation.file_id), JSON.stringify(current))
          return task
        }
      }
      assert.fail('交付未完成')
    }
    const [done] = await Promise.all([poll(), poll(), poll(), poll(), send(controls, { media_hold: false })])
    const saved = uploadFirst ? await lookup(look.id) : await append()
    report({ first, done, saved, calls: await calls() })
    assert.equal(saved.images.length, 2)
    const generated = saved.images.find(i => i.file_id === done.generation.file_id)
    assert.equal((await download(generated)).readUInt32BE(16), 80 + count)
    assert.deepEqual(await download(saved.images.find(i => i.id === input.upload_id)), files.get(input.upload_id).buffer)
    const winner = uploadFirst ? input.upload_id : generated.id
    for (const key of ['is_primary', 'is_view_default']) {
      assert.deepEqual(saved.images.filter(i => i[key]).map(i => i.id), [winner])
    }
  }
  const looks = await read(url)
  const rain = looks.find(i => i.name === '雨夜')
  const sun = looks.find(i => i.name === '晴天')
  const fixed = rain.images.find(i => i.is_primary)
  const main = rain.images.find(i => !i.is_primary)
  const target = url + '/' + rain.id
  const alternative = await upload('FRONT')
  const before = await send(target + '/uploads', { images: [alternative] })
  const other = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '周青',
  })
  const borrow = studio + '/entities/character/' + other.id + '/looks/borrowed'
  await read(borrow, { source_character_id: role.id, look_id: rain.id, image_id: fixed.id,
    file_id: fixed.file_id, purpose: '袖口细节' })
  const pinned = await read(borrow)
  const generate = () => send(target + '/tasks', { request_id: crypto.randomUUID(),
    model_id: 'story-image-model', view_angle: 'FRONT', actual_actor_id: null, additional_instruction: '保留长袖' })
  await send(controls, { media_hold: true })
  const late = await generate()
  await wait(async () => (await calls()).length === 3)
  const button = name => page.getByRole('button', { name, exact: true })
  const switchTo = name => page.locator('button[aria-pressed]').getByText(name, { exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(role.name).click()
    await button('定妆照').click()
  }
  page.setDefaultTimeout(15000)
  await open()
  await switchTo(rain.name).click()
  const choose = async (id, label, choice) => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/images/' + id + '/selection/' + choice))
    await page.getByRole('group', { name: /图片 \d+$/ }).nth(before.images.findIndex(i => i.id === id))
      .getByRole('button', { name: label }).click()
    const response = await receipt
    assert.equal(response.status(), 200, await response.text())
    assert.deepEqual(response.request().postDataJSON(), { expected_angle: 'FRONT', expected_image_id: fixed.id })
    report({ choice, receipt: (await response.json()).data })
  }
  await choose(main.id, '设为主图', 'primary')
  await choose(alternative.upload_id, /设为.*默认图/, 'view-default')
  await button('设为常用造型').click()
  await button('取消常用造型').waitFor()
  await switchTo(sun.name).click()
  await read(controls, { media_hold: false })
  const result = await wait(async () => (await lookup(rain.id)).images.length === 4 && await lookup(rain.id))
  await page.locator('button[aria-pressed=true]').getByText(sun.name, { exact: true }).waitFor()
  await open()
  await button('取消常用造型').waitFor()
  const reopened = await send(url)
  assert.deepEqual(reopened.filter(i => i.preferred).map(i => i.id), [rain.id])
  assert.deepEqual(reopened.find(i => i.id === sun.id), sun)
  assert.deepEqual(reopened.find(i => i.id === rain.id), result)
  assert.deepEqual(result.images.filter(i => i.is_primary).map(i => i.id), [main.id])
  assert.deepEqual(result.images.filter(i => i.is_view_default).map(i => i.id), [alternative.upload_id])
  const { outputs } = await read(api + '/api/v1/film/tasks/' + late.task_id + '/result')
  assert.equal(outputs[0].delivery_status, 'published')
  assert.equal((await download(result.images.find(i => i.file_id === outputs[0].file_id))).readUInt32BE(16), 83)
  assert.deepEqual(await read(borrow), pinned)
  assert.equal(pinned[0].file_id, fixed.file_id)
  assert.ok(result.images.some(i => i.id === fixed.id && i.file_id === fixed.file_id))
  assert.deepEqual(await download(fixed), files.get(fixed.id).buffer)
  const { asset_locations } = await read(studio + '/files/' + fixed.file_id)
  assert.ok(asset_locations.some(row => row.borrowed && row.asset_id === other.id))
  assert.equal((await calls()).length, 3)
  report({ late, outputs, result, pinned, asset_locations, calls: await calls() })
  const otherLooks = studio + '/entities/character/' + other.id + '/looks'
  const prepared = await send(otherLooks + '/prepare', { name: '工装', request_id: crypto.randomUUID() })
  const paths = [target + '/tasks', otherLooks + '/' + prepared.id + '/tasks']
  const data = { request_id: crypto.randomUUID(), actual_actor_id: null, model_id: 'story-image-model', view_angle: 'FRONT' }
  const race = await Promise.all(clients.map((client, i) => client.request.post(paths[i], { data })))
  const statuses = race.map(response => response.status())
  report({ statuses })
  assert.deepEqual([...statuses].sort(), [200, 409])
  const won = statuses.indexOf(200)
  const receipt = (await race[won].json()).data
  assert.equal((await read(paths[won], data)).task_id, receipt.task_id)
  assert.equal((await peer.request.post(paths[1 - won], { data })).status(), 409)
  await wait(async () => (await calls()).length === 4)
  report({ receipt, calls: await calls() })
} finally {
  await cleanup()
}
