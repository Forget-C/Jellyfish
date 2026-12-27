import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t39-', port: 25392, apiPort: 25393,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: 'kling' },
})
const record = data => process.stdout.write(JSON.stringify(data) + '\n')
try {
  const browser = () => device({ viewport: { width: 1440, height: 900 } })
  const page = await browser()
  const peer = await browser()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '巡夜人',
  })
  const url = studio + '/entities/character/' + role.id + '/looks'
  const looks = () => send(url + '?include_pending=true')
  const button = (view, name) => view.getByRole('button', { name, exact: true })
  const open = async view => {
    await view.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(view, role.name).click()
    await button(view, '定妆照').click()
  }
  const submit = async name => {
    await open(page)
    await button(page, '生成新套').click()
    await page.getByLabel('新套名称').fill(name)
    await button(page, '保存并配置生成').click()
    await button(page, '预览提示词').click()
    const pending = page.waitForResponse(r => r.url().includes(role.id + '/looks/') && r.url().endsWith('/tasks'))
    await button(page, '生成').last().click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.task_id
  }
  const row = id => peer.getByRole('status').filter({ hasText: id })
  const wait = async (name, status) => {
    for (let i = 0; i < 100; i++) {
      const look = (await looks()).find(item => item.name === name)
      if (look?.tasks[0]?.status === status) return look
      await page.waitForTimeout(200)
    }
    record(await send(controls))
    assert.fail(JSON.stringify(await looks()))
  }
  await send(controls, { media_hold: false, media_download_reply: 'lost' })
  const name = '取回'
  const id = await submit(name)
  const original = await wait(name, 'failed')
  record(original)
  await open(peer)
  await button(peer, name).and(peer.locator('button[aria-pressed]')).click()
  await row(id).getByText('已成图，未归档').waitFor({ timeout: 5000 })
  await button(row(id), '取回原图并重新归档').click()
  const look = await wait(name, 'succeeded')
  record(look)
  const file = look.images[0].file_id
  const bytes = await peer.request.get(studio + '/files/' + file + '/download')
  const { media_calls } = await send(controls)
  record(media_calls)
  assert.equal(createHash('sha256').update(await bytes.body()).digest('hex'), media_calls.find(c => c.download).digest)
  assert.equal(media_calls.filter(c => c.submit).length, 1)
  const archive = task => studio + '/generation-tasks/appearance-tasks/' + task + '/archive'
  assert.equal((await send(archive(id), {})).task_id, look.tasks[0].task_id)
  assert.equal((await send(studio + '/files/' + file)).usage_count, 1)
  await send(controls, { media_upload_loss: true })
  const lost = await submit('重存')
  await wait('重存', 'failed')
  await open(peer)
  await button(peer, '重存').and(peer.locator('button[aria-pressed]')).click()
  await button(row(lost), '取回原图并重新归档').click()
  const restored = await wait('重存', 'succeeded')
  record(restored)
  assert.equal(restored.images.length, 1)
  assert.equal(restored.tasks[0].archive_source, lost)
  const media = (await send(controls)).media_calls
  assert.equal(media.filter(c => c.download).length, 3)
  const originalFile = studio + '/files/' + restored.images[0].file_id
  assert.equal((await send(originalFile)).usage_count, 1)
  assert.equal(createHash('sha256').update(await (await peer.request.get(originalFile + '/download')).body()).digest('hex'), media.at(-1).digest)

  await send(controls, { media_hold: true })
  const { task_id: edit } = await send(url + '/' + look.id + '/tasks', {
    request_id: crypto.randomUUID(), view_angle: 'FRONT', model_id: 'story-image-model',
    mode: 'edit', look_image_id: look.images[0].id, edit_instruction: '增加银扣',
  })
  for (let i = 0; i < 100 && (await send(controls)).media_calls.filter(c => c.submit).length < 3; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).media_calls.filter(c => c.submit).length, 3)
  await send(controls, { unavailable_media_key: 'generated/' + look.tasks[0].task_id + '/0', media_hold: false })
  const stopped = await wait(name, 'succeeded')
  record(stopped)
  assert.equal(stopped.tasks[0].task_id, edit)
  assert.equal(stopped.tasks[0].delivery_status, 'conflicted')
  await send(controls, { unavailable_media_key: null })
  await open(peer)
  await button(peer, name).and(peer.locator('button[aria-pressed]')).click()
  await row(edit).getByText('已归档，未写入套别').waitFor({ timeout: 4000 })
  const archived = stopped.tasks[0].archived_file_id
  assert.ok(archived)
  const resource = studio + '/files/' + archived
  const base = url + '/' + look.id + '/tasks/' + edit
  const delivery = base + '/delivery?file_id=' + archived
  const adopt = base + '/adopt'
  const body = { file_id: archived, target_look_id: restored.id, request_id: crypto.randomUUID() }
  assert.equal((await send(resource)).usage_count, 0)
  await button(row(edit), '另行采用').click({ timeout: 4000 })
  await peer.getByLabel('目标套别').selectOption(restored.id)
  const modal = peer.getByRole('dialog', { name: '另行采用' })
  await modal.getByText(archived, { exact: false }).waitFor()
  for (const denied of ['update', 'execute']) {
    await send(controls, { subject: ['default', 'admin'], denied_actions: [denied] })
    assert.equal((await page.request.post(delivery)).status(), 403)
    assert.equal((await page.request.post(adopt, { data: body })).status(), 403)
  }
  await send(controls, { subject: ['default', 'admin'] })
  await send(controls, { unavailable_media_key: 'generated/' + edit + '/0' })
  assert.equal((await page.request.post(delivery)).status(), 409)
  assert.equal((await page.request.post(adopt, { data: body })).status(), 409)
  await send(controls, { unavailable_media_key: null })
  for (const invalid of [{ target_look_id: crypto.randomUUID() }, { target_look_id: look.id }, { file_id: file }]) {
    const response = await page.request.post(adopt, { data: { ...body, ...invalid } })
    assert.ok([404, 409].includes(response.status()), await response.text())
  }
  assert.equal((await send(resource)).usage_count, 0)
  const pending = peer.waitForResponse(r => r.url().endsWith('/' + edit + '/adopt'))
  await button(modal, '确认采用').click()
  const accepted = await pending
  assert.equal(accepted.status(), 200, await accepted.text())
  await send(adopt, accepted.request().postDataJSON())
  await open(peer)
  await button(peer, '重存').and(peer.locator('button[aria-pressed]')).click()
  await peer.locator('img[src*="' + archived + '"]').first().waitFor()
  const after = await looks()
  record(after)
  assert.deepEqual(after.find(item => item.id === look.id), stopped)
  assert.equal(after.find(item => item.id === restored.id).images.filter(item => item.file_id === archived).length, 1)
  assert.equal((await send(resource)).usage_count, 1)
  await button(peer, name).and(peer.locator('button[aria-pressed]')).click()
  await button(row(edit), '补交原套').click()
  await button(peer, '确认补交').click()
  await row(edit).getByText('生成成功').waitFor()
  await send(delivery, {})
  assert.equal((await send(resource)).usage_count, 2)
  const delivered = (await looks()).find(item => item.id === look.id)
  record(delivered)
  assert.equal(delivered.images.length, 2)
  assert.equal(delivered.tasks[0].delivery_status, 'published')
  assert.equal((await send(controls)).media_calls.filter(c => c.submit).length, 3)
  const final = (await send(controls)).media_calls
  record(final)
  const downloaded = await peer.request.get(resource + '/download')
  assert.equal(createHash('sha256').update(await downloaded.body()).digest('hex'), final.at(-1).digest)
  await send(controls, { media_submit_reply: 'lost' })
  const unknown = await submit('待核')
  const result = () => send(api + '/api/v1/film/tasks/' + unknown + '/result')
  for (let i = 0; i < 100 && (await result()).stage !== 'submission_unknown'; i++) await page.waitForTimeout(100)
  assert.equal((await result()).stage, 'submission_unknown')
  await open(peer)
  await button(peer, '待核').click()
  await row(unknown).getByText('外发受理未知，请先核实原任务。再次生成可能重复消耗。').waitFor({ timeout: 5000 })
  assert.equal(await row(unknown).getByRole('button', { name: /重试|补交|取回|采用/ }).count(), 0)
  assert.equal((await peer.request.post(archive(unknown))).status(), 409)
  assert.deepEqual((await result()).outputs, [])
  const receipts = await send(controls)
  record({ unknown, last: receipts.media_calls.at(-1) })
  assert.equal(receipts.media_calls.filter(c => c.submit).length, 4)
  assert.deepEqual(receipts.calls, [])
} finally {
  await cleanup()
}
