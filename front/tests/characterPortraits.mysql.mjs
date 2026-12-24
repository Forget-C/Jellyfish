import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-portraits-', port: 15102, apiPort: 18102,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send: request } = storyboardRequests(page, controls)
  const send = (path, data) => request(studio + path, data)
  const download = async fileId => {
    const response = await page.request.get(studio + '/files/' + fileId + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  const project_id = crypto.randomUUID()
  await send('/projects', { id: project_id, name: '档案照核验', style: '真人都市' })
  const path = '/entities/character'
  const role = { id: crypto.randomUUID(), name: '林渡', description: '短发，绿色衬衣', project_id }
  await send(path, role)
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  await button(role.name).click()
  await page.getByRole('heading', { name: '档案照' }).waitFor()
  await page.getByText('暂无档案照，请补充图片').waitFor()
  await button('展开角色设定').click({ trial: true })
  assert.equal(await page.getByLabel('角色设定', { exact: true }).isEnabled(), true)
  await request(controls, { media_hold: true })
  await button('生成图片').click()
  await page.getByRole('dialog').getByRole('button', { name: '生成', exact: true }).click()
  await page.getByText('档案照生成中，请等待').waitFor({ timeout: 6000 })
  await request(controls, { media_hold: false })
  await page.getByText('本图生成记录', { exact: true }).filter({ visible: true }).waitFor()
  const gallery = path + '/' + role.id + '/images'
  const rows = async target => (await send(target)).items
  const [generated] = await rows(gallery)
  assert.ok(generated.file_id)
  const bytes = await download(generated.file_id)
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [64, 96])
  const parameters = () => request(
    api + '/api/v1/film/tasks/asset-images/character/' + role.id + '/' + generated.id + '/parameters'
  )
  const history = await parameters()
  assert.ok(history.task_id)

  const upload = async color => {
    const buffer = await page.evaluate(fill => {
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      context.fillStyle = fill
      context.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      project_id, usage_kind: 'generation_upload',
      file: { name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(buffer, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    const { id } = (await response.json()).data
    assert.deepEqual(await download(id), Buffer.from(buffer, 'base64'))
    return id
  }
  const add = async (view_angle, color) => send(gallery, { view_angle, file_id: await upload(color) })
  const front = await add('FRONT', 'blue')
  const side = await add('LEFT', 'green')
  const detail = await add('DETAIL', 'red')
  const imageRole = { id: crypto.randomUUID(), project_id, name: '图片建档' }
  await send(path + '/image-source', { ...imageRole, images: [{ file_id: await upload('pink'), view_angle: 'BACK' }] })
  const reference = { role: 'identity', source_kind: 'character', source_id: role.id,
    source_image_id: generated.id, file_id: generated.file_id, view_angle: 'FRONT' }
  const other = { id: crypto.randomUUID(), project_id, name: '明确参考', references: [reference] }
  await send(path, other)

  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await button(role.name).click()
  await page.getByText('本图生成记录', { exact: true }).filter({ visible: true }).waitFor()
  await button('查看多角度图片').click()
  await button('设为正面默认图 ' + front.id).click()
  await button('设为正面默认图 ' + generated.id).waitFor()
  await page.getByRole('tab', { name: '侧面' }).click()
  await button('设为主图侧面图片 1').click()
  await button('设为主图侧面图片 1').waitFor({ state: 'hidden' })
  await page.getByRole('tab', { name: '细节' }).click()
  await button('放大细节图片 1').click()
  await page.keyboard.press('Escape')
  await button('关闭').last().click()
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await button(role.name).click()
  await button('预览细节图片 ' + detail.id).waitFor()
  const saved = await rows(gallery)
  const members = rows => rows.map(({ id, file_id, view_angle }) => ({ id, file_id, view_angle })).sort((a, b) => a.id - b.id)
  assert.deepEqual(members(saved), members([generated, front, side, detail]))
  assert.deepEqual(await download(generated.file_id), bytes)
  assert.deepEqual(saved.filter(row => row.is_primary).map(row => row.id), [side.id])
  assert.deepEqual(saved.filter(row => row.view_angle === 'FRONT' && row.is_view_default).map(row => row.id), [front.id])
  assert.deepEqual((await send(path + '/' + other.id)).references, [reference])
  assert.deepEqual(await parameters(), history)
  const imagePath = path + '/' + imageRole.id
  const before = await send(imagePath)
  const originals = await rows(imagePath + '/images')
  const otherPage = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  await otherPage.goto(origin + '/projects/' + project_id + '?tab=roles')
  await otherPage.getByRole('button', { name: imageRole.name, exact: true }).click()
  await otherPage.getByText('暂无生成记录').waitFor()
  assert.equal(await otherPage.getByLabel('角色设定', { exact: true }).isDisabled(), true)
  assert.equal(await otherPage.getByRole('button', { name: '生成图片' }).isEnabled(), true)
  assert.deepEqual(await send(imagePath), before)
  assert.deepEqual(await rows(imagePath + '/images'), originals)
  await request(controls, { unavailable_media_key: 'files/' + originals[0].file_id + '.png' })
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await button(imageRole.name).click()
  await page.getByText('档案照不可用，请重新选择图片').waitFor({ timeout: 5000 })
  assert.equal(await button('查看多角度图片').count(), 0)
  await request(controls, { unavailable_media_key: null })
  await button('重试图片').click()
  await button('查看多角度图片').waitFor()
  await page.getByText('暂无生成记录').waitFor()
  assert.deepEqual(await rows(imagePath + '/images'), originals)
  const calls = (await request(controls)).media_calls
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.model, 'gpt-image-1')
  assert.match(calls[0].body.prompt, /绿色衬衣/)
  const roles = await rows(path + '?project_id=' + project_id)
  assert.equal(roles.length, 3)
  for (const member of roles) {
    const url = path + '/' + member.id
    assert.equal((await send(url)).default_actor_id, null)
    assert.deepEqual(await send(url + '/looks?include_pending=true'), [])
  }
  assert.equal((await rows('/entities/actor?project_id=' + project_id)).length, 0)
  console.log(JSON.stringify({ project_id, role: role.id, imageRole: imageRole.id, task: history.task_id,
    saved: members(saved), primary: side.id, frontDefault: front.id, calls: calls.length }))
} finally {
  await cleanup()
}
