import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a4-t21-', port: 25212, apiPort: 25213,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const a = await create('actor', '江涛')
  const b = await create('actor', '张晨')
  const role = entities + 'character/' + (await create('character', '林渡')).id
  await assignActor(send, role, b.id)
  const looks = role + '/looks'
  const file = { name: '江涛.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const stage = async () => {
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const first = { upload_id: await stage(), view_angle: 'FRONT', actual_actor_id: a.id }
  const body = { name: '工装', request_id: crypto.randomUUID(), images: [first] }
  const confirm = data => send(looks + '/confirm-uploads', data)
  const work = await confirm(body)
  assert.equal(work.images[0].actual_actor.id, a.id)
  assert.deepEqual(await confirm(body), work)
  await assert.rejects(confirm({ ...body, images: [{ ...first, actual_actor_id: b.id }] }), /409/)
  const button = name => page.getByRole('button', { name, exact: true })
  const select = name => page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
    await select('工装')
  }
  const summary = text => page.getByText(text, { exact: true }).waitFor({ timeout: 6000 })
  await open()
  await summary('整套演员 · 江涛')
  const append = async actor => {
    await button('追加图片').click()
    await page.getByLabel('上传图片', { exact: true }).setInputFiles(file)
    await summary('已上传，尚未应用')
    if (actor) {
      await button('本次演员 · 未选角').click({ timeout: 5000 })
      await page.getByRole('radio', { name: actor.name, exact: true }).check()
      await button('确认选择').click()
    }
    const saved = page.waitForResponse(r => r.url().endsWith(work.id + '/uploads'))
    await button('保存定妆照').click()
    const result = await saved
    assert.ok(result.ok(), await result.text())
    const look = (await result.json()).data
    const member = look.images.find(row => !work.images.some(item => item.id === row.id))
    assert.equal(member.actual_actor?.id, actor?.id)
    assert.ok((await (await page.request.get(studio + '/files/' + member.file_id + '/download')).body()).equals(file.buffer))
    work.images = look.images
    return member
  }
  await append(a)
  await summary('整套演员 · 江涛')
  await append(b)
  await summary('多人')
  const source = await create('character', '借图来源')
  const sourceUrl = entities + 'character/' + source.id + '/looks'
  const receipt = await page.request.post(sourceUrl + '/uploads', { multipart: { file } })
  assert.ok(receipt.ok(), await receipt.text())
  const original = await send(sourceUrl + '/confirm-uploads', {
    ...body, request_id: crypto.randomUUID(), images: [{ ...first, upload_id: (await receipt.json()).data }],
  })
  await send(looks + '/borrowed', {
    source_character_id: source.id, look_id: original.id, image_id: original.images[0].id,
    file_id: original.images[0].file_id, purpose: '发型',
  })
  const unknown = await append()
  await summary('多人')
  await summary('部分未记录')
  await summary('实际演员未记录')
  const foreign = await create('actor', a.name, (await project()).id)
  const path = looks + '/' + work.id
  const record = (image, actor) => send(path + '/images/' + image.id + '/actor', { actor_id: actor.id }, 'PUT')
  await assert.rejects(record(unknown, foreign), /422/)
  await assert.rejects(record({ id: first.upload_id }, b), /409/)
  const row = { ...first, upload_id: await stage(), actual_actor_id: foreign.id }
  await assert.rejects(send(path + '/uploads', { images: [row] }), /422/)
  await assert.rejects(send(path + '/uploads', { images: [{ ...first, actual_actor_id: b.id }] }), /409/)
  const dinner = await confirm({ name: '晚宴', request_id: crypto.randomUUID(),
    images: [{ upload_id: await stage(), view_angle: 'LEFT' }] })
  await send(looks + '/prepare', { name: '未开工', request_id: crypto.randomUUID() })
  await assignActor(send, role, a.id)
  const read = async () => (await send(looks)).find(item => item.id === work.id).images
  await open()
  await summary('多人')
  await summary('部分未记录')
  assert.deepEqual(await read(), work.images)
  await select('晚宴')
  await summary('整套演员未记录')
  await select('未开工')
  await summary('待制作')
  await select('工装')
  await button('记录实际演员').click()
  await page.getByRole('radio', { name: b.name, exact: true }).check()
  const completed = page.waitForResponse(r => r.url().endsWith(unknown.id + '/actor'))
  await button('确认记录').click()
  const response = await completed
  assert.ok(response.ok(), await response.text())
  const recorded = (await response.json()).data
  assert.equal(recorded.actual_actor.id, b.id)
  await open()
  await summary('多人')
  assert.equal(await page.getByText('部分未记录').count(), 0)
  assert.deepEqual(await read(), work.images.map(item => item.id === unknown.id ? recorded : item))
  assert.deepEqual((await send(looks)).find(item => item.id === dinner.id), dinner)
  assert.equal((await send(role)).default_actor_id, a.id)
  console.log(work.id, unknown.id, dinner.id, (await read()).map(image => image.actual_actor.name))
} finally {
  await cleanup()
}
