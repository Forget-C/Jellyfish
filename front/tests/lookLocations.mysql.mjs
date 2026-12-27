import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { editLook } from './lookConfirmations.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a4-t43-', port: 25432, apiPort: 25433,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  await page.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { id } = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const roles = studio + '/entities/character'
  const create = name => send(roles, { id: crypto.randomUUID(), project_id: id, name })
  const source = await create('林渡')
  const target = await create('叶青')
  const url = roles + '/' + source.id + '/looks'
  const other = roles + '/' + target.id + '/looks'
  await page.setContent('<body style="background:teal">造型</body>')
  const file = { name: 'teal.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file, project_id: id } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const path = studio + '/files/' + file_id
  const preview = async () => {
    await page.goto(origin + '/files')
    await page.getByRole('button', { name: /预览teal/ }).click()
  }
  await preview()
  await page.getByText('未使用 · 0 处').waitFor()
  assert.equal((await send(path)).usage_count, 0)
  const choice = () => ({ file_id, upload_id: crypto.randomUUID(), view_angle: 'LEFT' })
  const work = await send(url + '/confirm-uploads', {
    name: '工装', request_id: crypto.randomUUID(), images: [choice(), choice()],
  })
  const base = url + '/' + work.id
  const image_id = work.images.find(row => !row.is_primary).id
  const derived = await send(base + '/derive', {
    name: '夜班', target_character_id: target.id, request_id: crypto.randomUUID(), images: [{ image_id, file_id }],
  })
  await send(other + '/borrowed', {
    source_character_id: source.id, look_id: work.id, image_id, file_id, purpose: '袖口细节',
  })
  const copy = other + '/' + derived.id
  await editLook(send, copy, { references: [{ file_id, role: 'identity' }] })
  await preview()
  const located = async (name, key, expected) => {
    const [detail] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name }).click()])
    await detail.getByText('文件定位', { exact: true }).waitFor({ timeout: 10000 })
    const params = new URL(detail.url()).searchParams
    assert.equal(params.get(key), expected)
    assert.equal(params.get('file'), file_id)
    console.log(detail.url())
    if (key === 'reference') await detail.getByText(/身份参考 · 图片/).waitFor({ timeout: 5000 })
    await detail.close()
  }
  await located(/叶青.*夜班.*长期参考/, 'reference', 'identity')
  for (const image of work.images) await located(new RegExp('林渡.*工装.*' + image.id), 'member', image.id)
  await located(/叶青.*借用定妆照.*袖口细节/, 'member', image_id)
  await located(new RegExp('叶青.*夜班.*' + derived.images[0].id), 'member', derived.images[0].id)
  const before = await send(path)
  assert.equal(before.usage_status, 'in_use')
  assert.equal(before.usage_count, 5)
  assert.deepEqual((await send(controls)).media_calls, [])
  await send(controls, { media_hold: true })
  const { task_id } = await send(base + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', mode: 'edit',
    look_image_id: image_id, view_angle: 'LEFT', edit_instruction: '左肩加银扣',
  })
  const waitFor = async check => {
    for (let i = 0; i < 150; i++) {
      if (await check()) return
      await page.waitForTimeout(150)
    }
    assert.fail('未等到任务状态变化')
  }
  try {
    await waitFor(async () => (await send(controls)).media_calls.length)
    const active = await send(path)
    console.log('active', active.task_locations, active.usage_count)
    assert.equal(active.usage_count, 6)
    assert.deepEqual(active.task_locations.map(row => [row.task_id, row.state, row.role]), [[task_id, 'running', 'input']])
    await preview()
    await page.getByText('使用中 · 6 处').waitFor()
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/tasks/' + task_id + '/result')),
      page.getByRole('button', { name: '查看输入任务' }).click(),
    ])
    assert.equal((await response.json()).data.status, 'running')
    await page.getByRole('dialog', { name: '任务结果' }).getByText('运行中', { exact: true }).waitFor()
    assert.equal((await page.request.delete(path)).status(), 409)
    await send(controls, { subject: ['default', 'reader'] })
    const hidden = await send(path)
    console.log('reader', hidden.usage_count, hidden.task_locations)
    assert.equal(JSON.stringify(hidden).includes(task_id), false)
    assert.equal(hidden.usage_count, null)
    assert.equal(hidden.can_request_deletion, false)
    assert.ok([403, 409].includes((await page.request.delete(path)).status()))
  } finally {
    await send(controls, { subject: ['default', 'admin'], media_hold: false })
  }
  await waitFor(async () => (await send(path)).task_locations[0]?.state === 'history')
  const [result] = await send(url + '?include_pending=true')
  assert.equal(result.tasks.find(row => row.task_id === task_id).status, 'succeeded')
  const output = result.images.find(row => row.file_id !== file_id)
  const archive = studio + '/files/' + output.file_id
  const bytes = await (await page.request.get(archive + '/download')).body()
  assert.ok(bytes.length)
  const uses = async () => (await send(path)).asset_locations
  await editLook(send, copy, { references: [] })
  const retained = before.asset_locations.filter(row => !row.reference_role)
  assert.deepEqual(await uses(), retained)
  const primary = work.images.find(row => row.is_primary)
  const removal = await page.request.delete(base + '/images/' + primary.id)
  assert.equal(removal.status(), 200, await removal.text())
  assert.deepEqual(await uses(), retained.filter(row => row.look_image_id !== primary.id))
  assert.deepEqual((await send(other))[0].images, derived.images)
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), file.buffer)
  assert.equal((await page.request.delete(base + '/images/' + output.id)).status(), 200)
  const historical = await send(archive)
  assert.equal(historical.usage_status, 'history')
  assert.equal(historical.generation_task_id, task_id)
  assert.deepEqual(await (await page.request.get(archive + '/download')).body(), bytes)
  await page.goto(origin + '/files')
  await page.getByRole('button', { name: '预览' + historical.name, exact: true }).click()
  await page.getByText('仅历史使用').first().waitFor()
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  const { body } = media_calls[0]
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), file.buffer)
  assert.match(body.prompt, /左肩加银扣/)
  console.log({ task_id, archive, file_id, remaining: await uses(), prompt: body.prompt })

  // 从项目资源生成后直接离开，候选从未采用，仍可从原任务查回。
  await page.goto(origin + '/projects/' + id + '?tab=actors')
  await page.getByRole('button', { name: '新建', exact: true }).first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill('青年短发，鼻梁有一颗小痣')
  const [accepted] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    page.getByRole('button', { name: '生成候选', exact: true }).click(),
  ])
  assert.equal(accepted.status(), 201, await accepted.text())
  const candidate = (await accepted.json()).data.task_id
  await page.getByText('已归档，待采用', { exact: true }).waitFor({ timeout: 20000 })
  await page.goto(origin + '/files')
  const original = await send(api + '/api/v1/film/tasks/' + candidate + '/result')
  const [unused] = original.outputs
  assert.equal(unused.delivery_reason, 'appearance_candidate')
  const candidateFile = studio + '/files/' + unused.file_id
  const detail = await send(candidateFile)
  assert.equal(detail.usage_status, 'history')
  assert.deepEqual(detail.asset_locations, [])
  assert.equal((await page.request.get(candidateFile + '/download')).status(), 200)
  assert.equal((await send(controls)).media_calls.length, 2)
  console.log({ candidate, candidateFile })
} finally {
  await cleanup()
}
