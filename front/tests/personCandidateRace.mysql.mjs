import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { appearanceSelection } from './appearance-selection.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'
import { raceReceipt, retryReceipt } from './personReceipt.mjs'
import { recordEvidence } from './appearance-evidence.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a6_t16-', port: 25616, apiPort: 26616,
  env: { RECORD_IMAGE_DIGEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const peer = await device({ viewport: { width: 1280, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const source = actors + '/image-source'
  const people = async () => (await send(actors + '?project_id=' + project.id)).items.map(row => row.id).sort()
  const entry = origin + '/projects/' + project.id + '?tab=actors'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const { status, choose } = appearanceSelection({ page, api, studio, send, button })
  const result = task => send(api + '/api/v1/film/tasks/' + task + '/result')
  const previews = []
  const generate = async (text, angles) => {
    await field('外貌要求').fill(text)
    for (const [i, angle] of angles.entries()) {
      if (i) await button('增加一张').click()
      await page.getByRole('combobox', { name: '视角 ' + (i + 1) }).click()
      await page.locator('.ant-select-item-option:visible').getByText(angle, { exact: true }).click()
    }
    const prompts = await field('最终提示词').evaluateAll(nodes => nodes.map(node => node.value))
    assert.deepEqual(prompts, angles.map(angle => defaultPrompt(text) + '\n视角：' + angle))
    previews.push(...prompts)
    const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await button('生成候选').click()
    const response = await pending
    assert.equal(response.status(), 201, await response.text())
    const { data } = await response.json()
    recordEvidence({ ...data, request: response.request().headers()['idempotency-key'] })
    assert.equal(data.task_ids.length, angles.length)
    return data
  }
  await page.goto(entry)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const fronts = ['卷发', '短发'].map(text => defaultPrompt(text) + '\n视角：正面')
  await send(controls, { media_hold_prompts: fronts })
  const a = await generate('卷发', ['正面', '侧面'])
  await button('继续调整').click()
  const b = await generate('短发', ['正面', '背面'])
  assert.equal(a.creation_id, b.creation_id)
  const [, side] = a.task_ids
  const [late, back] = b.task_ids
  const rounds = studio + '/generation-tasks/appearance-candidates/' + a.creation_id + '/rounds?project_id=' + project.id
  const expected = [b, a].map(({ batch_id, task_ids }) => ({ batch_id, task_ids }))
  assert.deepEqual(await send(rounds), expected)
  const photo = async (task, batch, angle) => {
    await status(task).getByText('已归档，待采用').waitFor({ timeout: 15000 })
    const { outputs, metadata: { appearance_candidate: basis } } = await result(task)
    assert.equal(basis.creation_id, a.creation_id)
    assert.equal(basis.batch_id, batch.batch_id)
    assert.equal(basis.view.angle, angle)
    assert.equal(outputs.length, 1)
    const file = outputs[0].file_id
    const bytes = await page.request.get(studio + '/files/' + file + '/download')
    assert.equal(bytes.status(), 200)
    const original = await bytes.body()
    const width = original.readUInt32BE(16)
    const digest = createHash('sha256').update(original).digest('hex')
    const { media_calls } = await send(controls)
    const preview = previews[(batch === a ? 0 : 2) + batch.task_ids.indexOf(task)]
    assert.equal(basis.execution_prompt, preview)
    const index = media_calls.findIndex(call => call.body.prompt === basis.execution_prompt)
    assert.equal(media_calls[index].digest, digest)
    assert.equal(width, 81 + index)
    assert.ok((await status(task).getByRole('img', { name: '外貌候选' }).getAttribute('src')).includes(file))
    recordEvidence({ task, file, angle, width, digest, ordinal: index + 1, body: media_calls[index].body })
    return { task, file, digest, prompt: basis.execution_prompt }
  }
  const switchBatch = number => page.getByRole('button', { name: new RegExp('^第 ' + number + ' 批') }).click()
  await switchBatch(1)
  const left = await photo(side, a, 'LEFT')
  await status(side).getByRole('button', { name: '放到左侧' }).click()
  await switchBatch(2)
  const right = await photo(back, b, 'BACK')
  const compare = async () => {
    for (const [name, item] of [['左侧', left], ['右侧', right]]) {
      const image = page.getByRole('group', { name, exact: true }).getByRole('img', { name: '对比照片' })
      assert.ok((await image.getAttribute('src')).includes(item.file))
    }
    await status(back).getByRole('button', { name: '取消选择' }).waitFor()
  }
  await status(back).getByRole('button', { name: '放到右侧' }).click()
  await choose(2, right)
  await button('外貌要求').click()
  const advice = '下一轮改用柔光'
  await field('本次建议').fill(advice)
  await button('生成与选择').click()
  await compare()
  for (const task of [a.task_id, late]) assert.equal((await result(task)).status, 'running')
  const firstPrompt = (await result(a.task_id)).metadata.appearance_candidate.execution_prompt
  await send(controls, { media_hold_prompts: [firstPrompt] })
  const spare = await photo(late, b, 'FRONT')
  assert.equal((await result(a.task_id)).status, 'running')
  await compare()
  await send(controls, { media_hold_prompts: [] })
  await switchBatch(1)
  const first = await photo(a.task_id, a, 'FRONT')
  await switchBatch(2)
  await compare()
  await button('外貌要求').click()
  assert.equal(await field('本次建议').inputValue(), advice)
  await button('生成与选择').click()
  await choose(1, first)
  await button('生成与选择').click()
  await choose(1, left)
  const name = field('演员姓名')
  await name.fill('江涛')
  const confirm = async code => {
    const pending = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
    await button('确认创建演员').click()
    const response = await pending
    assert.equal(response.status(), code, await response.text())
    const body = response.request().postDataJSON()
    recordEvidence({ code, body })
    return body
  }
  // 确认后、写入前使第三张原件暂不可用。两端先各收一次拒绝，再让页面重试。
  await page.route(source.replace(api, origin), async route => {
    await send(controls, { unavailable_media_key: 'generated/' + side + '/0' })
    await raceReceipt(route, peer, api, 409, data => !data)
    await route.fulfill({ response: await route.fetch() })
  }, { times: 1 })
  const failed = await confirm(409)
  assert.deepEqual(failed.images.map(row => row.file_id), [right.file, first.file, left.file])
  assert.deepEqual(await people(), [])
  for (const item of [left, first, right]) assert.deepEqual((await send(studio + '/files/' + item.file)).asset_locations, [])
  await page.getByText(/档案照 3 无法采用，本次未建档/).waitFor()
  await status(side).getByRole('button', { name: '取消选择' }).click()
  await button('核对建档').click()
  assert.equal(await name.inputValue(), '江涛')
  await retryReceipt(page, peer, api, source.replace(api, origin), data => data.id)
  const saved = await confirm(201)
  assert.deepEqual(saved.images, failed.images.slice(0, 2))
  assert.deepEqual(await people(), [saved.id])
  await send(controls, { unavailable_media_key: null })
  const members = async id => (await send(actors + '/' + id + '/images')).items.filter(row => row.file_id)
  const rows = await members(saved.id)
  assert.equal(rows.length, 2)
  for (const [item, angle] of [[right, 'BACK'], [first, 'FRONT']]) {
    const row = rows.find(row => row.file_id === item.file)
    assert.equal(row.view_angle, angle)
    assert.equal(row.is_primary, item === right)
    assert.ok(row.is_view_default)
    assert.equal((await send(studio + '/files/' + item.file)).asset_locations[0].image_id, row.id)
  }
  for (const subject of [['default', 'artist'], ['another', 'admin']]) {
    await send(controls, { subject })
    const response = await peer.request.post(source, { data: saved })
    recordEvidence({ subject, code: response.status() })
    assert.ok([403, 404, 409, 422].includes(response.status()))
    assert.ok(!(await response.json()).data)
  }
  await send(controls, { subject: ['default', 'admin'] })
  await button('确认创建演员').waitFor({ state: 'hidden' })
  await page.goto(entry)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await button('恢复本机草稿').click({ timeout: 5000 })
  await button('恢复本机草稿').waitFor({ state: 'hidden', timeout: 5000 })
  assert.equal(await field('本次建议').inputValue(), advice)
  await page.goto(entry + '&candidateTask=' + first.task)
  await status(first.task).getByRole('button', { name: '另行采用' }).click()
  await name.fill('江河')
  const other = await confirm(201)
  assert.notEqual(other.id, saved.id)
  assert.deepEqual(await people(), [saved.id, other.id].sort())
  assert.deepEqual((await members(other.id)).map(row => row.file_id), [first.file])
  assert.deepEqual(await members(saved.id), rows)
  assert.deepEqual(await send(rounds), expected)
  const photos = [left, right, spare, first]
  assert.equal(new Set(photos.map(item => item.digest)).size, 4)
  for (const item of photos) {
    assert.equal((await result(item.task)).outputs[0].file_id, item.file)
    const path = studio + '/files/' + item.file
    const response = await peer.request.get(path + '/download')
    assert.equal(response.status(), 200)
    assert.equal(createHash('sha256').update(await response.body()).digest('hex'), item.digest)
    const detail = await send(path)
    assert.ok(detail.task_locations.some(row => row.task_id === item.task && row.state === 'history'))
    assert.equal(detail.asset_locations.length, item === first ? 2 : item === right ? 1 : 0)
  }
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(row => row.body.prompt).sort(), previews.sort())
  assert.deepEqual(media_calls.map(row => row.body.prompt).sort(), photos.map(item => item.prompt).sort())
  assert.ok(media_calls.every(row => row.body.n === 1 && !row.body.prompt.includes(advice)))
  recordEvidence({ members: rows.map(row => row.id), images: media_calls.length })
} finally { await cleanup() }
