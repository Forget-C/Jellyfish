import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-character-looks-', port: 15104, apiPort: 18104,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  const bytes = await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
  const file = { name: 'dress.png', mimeType: 'image/png', buffer: bytes }
  const data = { request_id: crypto.randomUUID(), name: '工装', view_angle: 'BACK', file }
  const create = async () => {
    const response = await page.request.post(url, { multipart: data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const saved = await create()
  assert.equal(saved.character_id, role.id)
  assert.equal(saved.name, '工装')
  assert.equal(saved.images.length, 1)
  const image = saved.images[0]
  assert.equal(image.view_angle, 'BACK')
  assert.equal(image.source, 'upload')
  assert.equal(image.actual_actor, null)
  assert.deepEqual(saved.references, [])
  assert.equal(saved.derived_from, null)
  assert.equal(image.is_primary, true)
  assert.equal(image.is_view_default, true)
  assert.deepEqual(await send(url), [saved])
  assert.deepEqual((await send(entity + '/images')).items, [])
  const download = studio + '/files/' + image.file_id
  assert.equal((await page.request.delete(download)).status(), 409)
  assert.deepEqual(await (await page.request.get(download + '/download')).body(), bytes)
  assert.deepEqual(await create(), saved)
  const reject = async (changes, status) => {
    const response = await page.request.post(url, { multipart: { ...data, request_id: crypto.randomUUID(), ...changes } })
    assert.equal(response.status(), status, await response.text())
    assert.deepEqual(await send(url), [saved])
  }
  await reject({ request_id: data.request_id, name: '晚宴' }, 409)
  await reject({ name: '  ' }, 422)
  await reject({ file: { ...file, buffer: Buffer.from('broken') } }, 422)
  await reject({ view_angle: 'unknown' }, 422)
  assert.equal((await page.request.delete(entity)).status(), 409)
  assert.equal((await page.request.delete(studio + '/projects/' + project.id)).status(), 409)
  const writes = []
  page.on('request', r => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push(new URL(r.url()).pathname)
  })
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('林渡').click()
  await button('定妆照').click()
  await page.getByText('工装', { exact: true }).waitFor()
  await button('新建定妆照').click()
  await button('保存定妆照').click()
  await page.getByText('请输入套名').waitFor()
  const name = page.getByRole('textbox', { name: '套名' })
  await name.fill('晚宴')
  await button('保存定妆照').click()
  await page.getByText('请上传定妆照图片').waitFor()
  await button('取消新建').click()
  await button('放弃修改并离开').click()
  assert.deepEqual(await send(url), [saved])
  await button('新建定妆照').click()
  await name.fill('晚宴')
  await page.getByRole('radio', { name: '侧面' }).check()
  const input = page.getByLabel('上传图片', { exact: true })
  await input.setInputFiles({ ...file, buffer: Buffer.from('broken') })
  await button('保存定妆照').click()
  await page.getByText(/请选择可读取/).waitFor()
  assert.equal(await name.inputValue(), '晚宴')
  assert.deepEqual(await send(url), [saved])
  const portrait = await page.screenshot({ clip: { x: 500, y: 150, width: 100, height: 200 } })
  await input.setInputFiles({ ...file, buffer: portrait })
  await button('保存定妆照').click()
  await page.getByText('晚宴', { exact: true }).waitFor()
  const another = await device({ viewport: { width: 390, height: 844 } })
  await another.goto(origin + '/projects/' + project.id + '?tab=roles')
  await another.getByRole('button', { name: '林渡', exact: true }).click()
  await another.getByRole('tab', { name: '图片', exact: true }).click()
  await another.getByRole('button', { name: '定妆照', exact: true }).click()
  await another.getByText('晚宴', { exact: true }).waitFor()
  const list = await storyboardRequests(another).send(url)
  assert.equal(list.length, 2)
  const look = list.find(item => item.name === '晚宴')
  assert.equal(look.character_id, role.id)
  assert.equal(look.images[0].view_angle, 'LEFT')
  const photo = studio + '/files/' + look.images[0].file_id
  assert.deepEqual(await (await another.request.get(photo + '/download')).body(), portrait)
  assert.equal((await send(entity)).default_actor_id, null)
  assert.deepEqual((await send(entity + '/images')).items, [])
  assert.deepEqual((await send(url + '?include_pending=true')).map(item => item.tasks), [[], []])
  const runtime = await send(controls)
  assert.deepEqual(runtime.media_calls, [])
  assert.deepEqual(runtime.calls, [])
  assert.deepEqual(writes, [new URL(url).pathname, new URL(url).pathname])
  console.log({ saved, look, writes })
} finally {
  await cleanup()
}
