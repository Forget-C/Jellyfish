// 样本 G/M：核对完成后失去一张原件，整组暂停，重新确认后拒绝旧请求。
import { recordEvidence } from './appearance-evidence.mjs'
import { appearanceSelection } from './appearance-selection.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t19-', port: 28319, apiPort: 29319,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '江边', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const actors = studio + '/entities/actor'
  const subject = ['default', 'artist']
  await send(controls, { subject })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const { submit, status, choose } = appearanceSelection({ page, api, studio, send, button })
  const [front] = await submit('卷发', ['正面'])
  await button('继续调整').click()
  const [side] = await submit('短发', ['侧面'])
  await choose(1, front)
  const name = page.getByRole('textbox', { name: '演员姓名' })
  const info = page.getByRole('textbox', { name: '外貌补充信息（可选）' })
  await name.fill('江涛')
  await info.fill('眉尾短痣')
  await button('生成与选择').click()
  await choose(2, side)
  await status(side.task).getByRole('button', { name: '设为主图' }).click()
  await status(side.task).getByText('主图', { exact: true }).waitFor()
  for (const photo of [front, side]) {
    const image = status(photo.task).getByRole('img', { name: '外貌候选' })
    assert.ok((await image.getAttribute('src')).includes(photo.file))
    await image.evaluate(img => img.decode())
  }
  const confirm = async () => {
    const pending = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
    await button('确认创建演员').click()
    return pending
  }
  await send(controls, { unavailable_media_key: 'generated/' + side.task + '/0' })
  const failed = await confirm()
  const original = failed.request().postDataJSON()
  assert.equal(failed.status(), 409, await failed.text())
  recordEvidence({ project: project.id, first: await failed.json(), original })
  assert.deepEqual(original.images.map(image => image.file_id), [front.file, side.file])
  assert.equal(original.primary_file_id, side.file)
  assert.deepEqual((await send(actors + '?project_id=' + project.id)).items, [])
  assert.equal((await page.request.get(studio + '/files/' + front.file + '/download')).status(), 200)
  for (const photo of [front, side]) {
    assert.deepEqual((await send(studio + '/files/' + photo.file)).asset_locations, [])
  }
  await page.getByText('档案照 2 无法采用，本次未建档。', { exact: false }).waitFor({ timeout: 4000 })
  await status(side.task).getByText('档案照 2', { exact: true }).waitFor({ timeout: 4000 })
  assert.equal(await name.inputValue(), '江涛')
  assert.equal(await info.inputValue(), '眉尾短痣')
  // 查看资格暂不可用时仍能撤选。仅在重新获准后进行剩余选图的写入。
  await send(controls, { subject, denied_projects: [project.id] })
  await button('生成与选择').click()
  const denied = page.waitForResponse(r => r.url().endsWith('/files/' + front.file) && [403, 404].includes(r.status()), { timeout: 5000 })
  await button('核对建档').click()
  await denied
  await status(front.task).getByText('暂时无法核对采用去处').waitFor({ timeout: 4000 })
  await status(front.task).getByRole('button', { name: '取消选择' }).waitFor({ timeout: 4000 })
  await send(controls, { subject })
  await status(side.task).getByRole('button', { name: '取消选择' }).click()
  await button('核对建档').click()
  assert.equal(await name.inputValue(), '江涛')
  assert.equal(await info.inputValue(), '眉尾短痣')
  assert.equal(await status(side.task).count(), 0)
  await status(front.task).getByText('主图', { exact: true }).waitFor()
  assert.deepEqual((await send(actors + '?project_id=' + project.id)).items, [])
  const saved = await confirm()
  assert.equal(saved.status(), 201, await saved.text())
  const reduced = saved.request().postDataJSON()
  assert.deepEqual(reduced.images, [original.images[0]])
  assert.equal(reduced.primary_file_id, front.file)
  assert.equal(reduced.id, original.id)
  await send(controls, { unavailable_media_key: null })
  assert.equal((await page.request.get(studio + '/files/' + side.file + '/download')).status(), 200)
  const stale = await page.request.post(actors + '/image-source', { data: original })
  assert.equal(stale.status(), 409, await stale.text())
  assert.equal((await send(actors + '/image-source', reduced)).id, reduced.id)
  await page.context().close()
  const fresh = await device({ viewport: { width: 1440, height: 900 } })
  track(fresh)
  await fresh.goto(origin + '/projects/' + project.id + '?tab=actors')
  await fresh.getByText('江涛', { exact: true }).first().waitFor({ timeout: 5000 })
  const people = (await send(actors + '?project_id=' + project.id)).items
  assert.deepEqual(people.map(actor => actor.id), [reduced.id])
  assert.equal(people[0].supplementary_info, '眉尾短痣')
  const members = (await send(actors + '/' + reduced.id + '/images')).items
  assert.equal(members.length, 1)
  const [member] = members
  assert.equal(member.file_id, front.file)
  assert.equal(member.view_angle, 'FRONT')
  assert.equal(member.is_primary, true)
  assert.equal(member.is_view_default, true)
  for (const photo of [front, side]) {
    assert.equal((await send(api + '/api/v1/film/tasks/' + photo.task + '/result')).outputs[0].file_id, photo.file)
  }
  // 普通发起人核实可见的正式位置。全局使用次数无法完整核对时保留未知。
  const used = await send(studio + '/files/' + front.file)
  assert.equal(used.usage_count, null)
  assert.equal(used.visible_usage_count, 2)
  assert.equal(used.usage_status, 'in_use')
  assert.equal(used.asset_locations[0].image_id, member.id)
  const unused = await send(studio + '/files/' + side.file)
  assert.equal(unused.usage_status, 'in_use')
  assert.equal(unused.visible_usage_count, 1)
  assert.equal(unused.can_request_deletion, false)
  assert.ok(unused.task_locations.some(row => row.task_id === side.task && row.state === 'recoverable'))
  assert.deepEqual(unused.asset_locations, [])
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(row => row.body.n), [1, 1])
  recordEvidence({ reduced, member: member.id, stale: stale.status(), media: media_calls.length, calls })
} finally {
  await cleanup()
}
