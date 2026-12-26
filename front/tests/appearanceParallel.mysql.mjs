// 样本 M。两个独立浏览器从同一演员详情并发提交，按实收提示词控制每张原图的返回。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const record = event => process.stdout.write(JSON.stringify(event) + '\n')
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t35-', port: 28335, apiPort: 29335,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const controls = api + '/test/runtime-controls'
  const clients = await Promise.all([1440, 1280].map(async width => {
    const page = await device({ viewport: { width, height: 900 } })
    return { page, send: storyboardRequests(page, controls).send }
  }))
  const [{ page, send }, peer] = clients
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛' })
  const images = actors + '/' + actor.id + '/images'
  const album = async client => (await client.send(images)).items
  const empty = await album(peer)
  assert.ok(empty.every(row => !row.file_id))
  const members = async () => {
    const rows = await album(clients[0])
    assert.deepEqual(await album(peer), rows)
    assert.deepEqual(rows.filter(row => !row.file_id), empty)
    return rows.filter(row => row.file_id)
  }
  const labels = { FRONT: '正面', LEFT: '侧面', BACK: '背面', UNKNOWN: '角度未定' }
  const prepare = async ({ page, send }, angle, text) => {
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(actor.name).first().click()
    await page.locator('input[value="江涛"]').waitFor()
    await button('直接补图').click()
    await page.getByRole('textbox', { name: '外貌要求' }).fill(text)
    await page.getByRole('combobox', { name: '视角 1' }).click()
    await page.locator('.ant-select-item-option:visible').getByText(labels[angle], { exact: true }).click()
    const prompt = await page.getByRole('textbox', { name: '最终提示词' }).inputValue()
    assert.ok(prompt.includes(text))
    return async () => {
      const pending = page.waitForResponse(r => r.url().includes('/actor-portraits/' + actor.id) && r.request().method() === 'POST')
      await button('生成并补入档案').click()
      const response = await pending
      assert.equal(response.status(), 201, await response.text())
      const { task_id: id, reused } = (await response.json()).data
      assert.ok(id && !reused)
      return {
        id, page, prompt, angle,
        read: () => send(api + '/api/v1/film/tasks/' + id + '/result'),
      }
    }
  }
  const submitPair = async (left, right) => {
    const before = await members()
    const offset = (await send(controls)).media_calls.length
    const requests = await Promise.all([prepare(clients[0], ...left), prepare(peer, ...right)])
    await send(controls, { media_hold: true })
    const pair = await Promise.all(requests.map(submit => submit()))
    assert.notEqual(pair[0].id, pair[1].id)
    for (let i = 0; i < 100 && (await send(controls)).media_calls.length < offset + 2; i++) await page.waitForTimeout(100)
    const calls = (await send(controls)).media_calls
    assert.equal(calls.length, offset + 2)
    for (const task of pair) {
      assert.equal((await task.read()).status, 'running')
      const index = calls.findIndex(call => call.body.prompt === task.prompt)
      assert.ok(index >= offset)
      task.width = 81 + index
    }
    assert.deepEqual(await members(), before)
    record({ project: project.id, actor: actor.id, running: pair.map(t => t.id), count: before.length })
    return pair
  }
  const published = async task => {
    await task.page.getByText('已补入原演员档案', { exact: true }).waitFor({ timeout: 12000 })
    const result = await task.read()
    assert.equal(result.status, 'succeeded')
    const basis = result.metadata.appearance_candidate
    assert.equal(basis.portrait_actor_id, actor.id)
    assert.equal(basis.view?.angle ?? 'UNKNOWN', task.angle)
    assert.equal(basis.execution_prompt, task.prompt)
    assert.equal(result.outputs.length, 1)
    const [output] = result.outputs
    assert.equal(output.delivery_status, 'published')
    const file = output.file_id
    const original = await task.page.request.get(studio + '/files/' + file + '/download')
    assert.equal(original.status(), 200)
    assert.equal((await original.body()).readUInt32BE(16), task.width)
    const row = (await album(peer)).find(item => item.file_id === file)
    assert.equal(row.view_angle, task.angle)
    record({ task: task.id, file, member: row.id, width: task.width, angle: row.view_angle })
    return row
  }
  const [front, unknown] = await submitPair(['FRONT', '短发'], ['UNKNOWN', '长发'])
  await send(controls, { media_hold: false, media_hold_prompts: [front.prompt] })
  const first = await published(unknown)
  assert.equal((await front.read()).status, 'running')
  assert.deepEqual(await members(), [first])
  assert.ok(first.is_primary && !first.is_view_default)
  await send(controls, { media_hold_prompts: [] })
  const second = await published(front)
  assert.ok(!second.is_primary && second.is_view_default)
  assert.equal((await members()).length, 2)

  // 同一缺省角度同时放行，两次交付都需保留，默认由首先完成写入的成员取得。
  const sides = await submitPair(['LEFT', '侧面长发'], ['LEFT', '侧面短发'])
  await send(controls, { media_hold: false })
  await Promise.all(sides.map(published))
  const four = await members()
  assert.equal(four.length, 4)
  const defaults = (rows, angle) => rows.filter(row => row.view_angle === angle && row.is_view_default)
  assert.equal(defaults(four, 'LEFT').length, 1)
  const [fixed] = defaults(four, 'LEFT')
  const choice = four.find(row => row.view_angle === 'LEFT' && row.id !== fixed.id)
  assert.deepEqual(four.filter(row => row.is_primary), [first])
  const roles = studio + '/entities/character'
  const role = await send(roles, {
    id: crypto.randomUUID(), project_id: project.id, name: '青年林渡', default_actor_id: actor.id,
    references: [{ role: 'identity', source_kind: 'actor', source_id: actor.id,
      source_image_id: fixed.id, file_id: fixed.file_id, view_angle: 'LEFT' }],
  })
  const reference = await peer.send(roles + '/' + role.id)
  assert.equal(reference.references[0].source_image_id, fixed.id)
  const [late, early] = await submitPair(['BACK', '背面长发'], ['BACK', '背面短发'])
  await peer.send(images + '/' + choice.id, {
    is_primary: true, is_view_default: true,
    expected_choice: { file_id: choice.file_id, view_angle: 'LEFT', primary: first.id, view_default: fixed.id },
  }, 'PATCH')
  const chosen = await members()
  assert.equal(chosen.find(row => row.is_primary).id, choice.id)
  assert.equal(defaults(chosen, 'LEFT')[0].id, choice.id)
  await send(controls, { media_hold: false, media_hold_prompts: [late.prompt] })
  const preferred = await published(early)
  assert.equal((await late.read()).status, 'running')
  assert.ok(preferred.is_view_default && !preferred.is_primary)
  assert.equal((await members()).length, 5)
  await send(controls, { media_hold_prompts: [] })
  const last = await published(late)
  assert.ok(!last.is_view_default && !last.is_primary)
  const six = await members()
  assert.equal(six.length, 6)
  assert.deepEqual(six.filter(row => row.view_angle !== 'BACK'), chosen)
  assert.equal(six.filter(row => row.is_primary).length, 1)
  assert.deepEqual(defaults(six, 'UNKNOWN'), [])
  for (const [angle, id] of [['FRONT', second.id], ['LEFT', choice.id], ['BACK', preferred.id]]) {
    assert.deepEqual(defaults(six, angle).map(row => row.id), [id])
  }
  assert.deepEqual(await send(roles + '/' + role.id), reference)
  // 按原交付回执从两端同时重放。已改过的默认图和固定参考都不能被回执改回去。
  const tasks = [front, unknown, ...sides, late, early]
  const { media_calls: calls, calls: textCalls } = await send(controls)
  assert.equal(calls.length, 6)
  assert.deepEqual(textCalls, [])
  const portrait = await (await page.request.get(studio + '/files/' + second.file_id + '/download')).body()
  for (const task of tasks) {
    const request = calls.find(call => call.body.prompt === task.prompt)
    assert.equal(request.body.n, 1)
    if ([front, unknown].includes(task)) assert.ok(!request.body.images?.length)
    else assert.deepEqual(request.body.images, [{ image_url: 'data:image/png;base64,' + portrait.toString('base64') }])
    const current = await task.read()
    const file = current.outputs[0].file_id
    const row = six.find(member => member.file_id === file)
    const replay = {
      file_id: file, request_id: current.metadata.appearance_candidate.portrait_request_id, view_angle: task.angle,
    }
    assert.ok(replay.request_id)
    const receipts = await Promise.all(clients.map(client => client.send(images, replay)))
    assert.deepEqual(receipts.map(item => item.id), [row.id, row.id])
    const detail = await send(studio + '/files/' + file)
    assert.equal(detail.usage_count, row.id === fixed.id ? 2 : 1)
    assert.equal(detail.asset_locations[0].asset_id, actor.id)
    assert.equal(detail.asset_locations[0].image_id, row.id)
    assert.equal((await page.request.delete(studio + '/files/' + file)).status(), 409)
    assert.deepEqual((await task.read()).outputs, current.outputs)
  }
  await page.reload()
  await page.getByRole('button', { name: actor.name, exact: true }).first().click()
  await page.locator('input[value="江涛"]').waitFor()
  assert.deepEqual(await members(), six)
  assert.deepEqual(await peer.send(roles + '/' + role.id), reference)
  assert.equal((await send(controls)).media_calls.length, 6)
  assert.deepEqual((await send(controls)).calls, [])
  record({ primary: choice.id, fixed: fixed.id, front: second.id, back: preferred.id })
} finally { await cleanup() }
