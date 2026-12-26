import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a4-t33-', port: 25332, apiPort: 25333,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '短发，绿色衬衣',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const upload = async file => {
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), 200, await response.text())
    return (await response.json()).data
  }
  const second = await upload(files[1])
  const first = await upload(files[0])
  const batch = {
    name: '工装', request_id: crypto.randomUUID(),
    images: [
      { upload_id: first, view_angle: 'LEFT' },
      { upload_id: second, view_angle: 'LEFT' },
    ],
  }
  const look = await send(url + '/confirm-uploads', batch)
  const actor = await send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name: '江涛', facial_features: '眉尾有痣',
  })
  const other = await send(url + '/confirm-uploads', {
    name: '工装冬季', request_id: crypto.randomUUID(),
    images: [{ upload_id: await upload(files[1]), view_angle: 'LEFT', actual_actor_id: actor.id }],
  })
  await send(url + '/preferred', { look_id: look.id, expected_look_id: null }, 'PUT')
  page.setDefaultTimeout(15000)
  const home = origin + '/projects/' + project.id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(home, { timeout: 60000 })
    await button('林渡').click()
    await page.getByRole('button', { name: '工装', exact: true, pressed: true }).waitFor()
  }
  await send(entity + '/default-actor', { actor_id: actor.id, expected_actor_id: null }, 'PUT')
  const actorUrl = studio + '/entities/actor/' + actor.id
  const copy = await send(actorUrl + '/publish-to-library', { name: crypto.randomUUID(), expected_actor_fields: { facial_features: actor.facial_features } })
  const uploadPhoto = await page.request.post(studio + '/files/upload', { multipart: { file: files[0] } })
  const photo = await send(actorUrl + '/images', { view_angle: 'FRONT', file_id: (await uploadPhoto.json()).data.id })
  await open()
  await button('定妆照').click()
  const source = look.images.find(image => !image.is_primary)
  const group = page.getByRole('group').filter({ has: page.locator('img[src*="' + source.file_id + '"]') })
  await group.getByRole('button', { name: '局部修改', exact: true }).click()
  await page.getByLabel('修改要求').fill('右肩加银扣')
  await page.getByLabel('保持内容').fill('保留袖口')
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  const pending = page.waitForResponse(r => r.url().endsWith(look.id + '/tasks'))
  await button('生成').last().click()
  const response = await pending
  assert.ok(response.ok(), await response.text())
  assert.equal(response.request().postDataJSON().look_image_id, source.id)
  const task = (await response.json()).data.task_id
  const current = async () => (await send(url + '?include_pending=true')).find(row => row.id === look.id)
  for (let i = 0; i < 120 && (await current()).images.length < 3; i++) await page.waitForTimeout(200)
  const work = await current()
  const job = work.tasks.find(item => item.task_id === task)
  assert.equal(job.delivery_status, 'published')
  const result = work.images.find(image => image.file_id === job.generation.file_id)
  const { media_calls } = await send(controls)
  assert.equal(media_calls.length, 1)
  const body = media_calls[0].body
  assert.equal(body.prompt, prompt)
  assert.equal(body.n, 1)
  assert.equal(body.model, job.generation.model_name)
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), files[source.id === first ? 0 : 1].buffer)
  const members = [...work.images, ...other.images]
  const snapshot = async () => Promise.all([send(entity), send(url), ...members.map(image => send(studio + '/files/' + image.file_id).then(row => row.asset_locations))])
  const before = await snapshot()
  await open()
  await button(other.name).click()
  await button('双图比较').click()
  const choose = async (side, image) => {
    await page.getByRole('combobox', { name: side, exact: true }).selectOption(image.id)
    const img = page.getByRole('img', { name: side, exact: true })
    await img.evaluate(node => node.decode())
    assert.ok((await img.getAttribute('src')).includes(image.file_id))
  }
  await choose('左侧', source)
  await choose('右侧', result)
  for (const side of ['左侧', '右侧']) {
    await page.getByRole('img', { name: side, exact: true }).click()
    await page.locator('.ant-image-preview-img').waitFor()
    await page.locator('[data-icon="zoom-in"]:visible').click()
    await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.ant-image-preview-img')).transform).a > 1)
    await page.keyboard.press('Escape')
    await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  }
  const pair = async (left, right) => {
    assert.equal(await page.getByRole('combobox', { name: '左侧', exact: true }).inputValue(), left.id)
    assert.equal(await page.getByRole('combobox', { name: '右侧', exact: true }).inputValue(), right.id)
  }
  await choose('左侧', other.images[0])
  await pair(other.images[0], result)
  await choose('右侧', source)
  await pair(other.images[0], source)
  await button('退出比较').click()
  await button('双图比较').click()
  await pair({ id: '' }, { id: '' })
  await button('退出比较').click()
  await button('返回').last().click()
  await button('林渡').click()
  await button('双图比较').click()
  assert.deepEqual(await snapshot(), before)
  process.stdout.write(JSON.stringify({ role: role.id, source, result, task, body, input: response.request().postDataJSON(), prompt, job }) + '\n')
  await button(other.name).click()
  await choose('左侧', other.images[0])
  await choose('右侧', result)
  const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
  await draft.fill('未存文字')
  const manage = button('管理江涛的档案照')
  const back = name => page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: '返回', exact: true }).click()
  const verifyDraft = async () => {
    await manage.waitFor()
    assert.equal(await draft.inputValue(), '未存文字')
    await page.getByRole('button', { name: other.name, pressed: true }).waitFor()
    await pair(other.images[0], result)
  }
  await button('默认演员 · 江涛').click()
  await button('智能创建演员').click()
  await page.getByRole('textbox', { name: '外貌要求' }).waitFor()
  await back('智能创建')
  await verifyDraft()
  await manage.click()
  await button('查看多角度图片').click()
  await button('批量操作').click()
  const check = page.getByRole('checkbox', { name: '选择档案照 ' + photo.id, exact: true })
  await check.check()
  await button('退出批量').click()
  await button('批量操作').click()
  assert.equal(await check.isChecked(), false)
  await button('退出批量').click()
  await page.getByRole('dialog', { name: /图片集合/ }).getByRole('button', { name: '关闭', exact: true }).last().click()
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '更新入库副本', exact: true }).click()
  await page.getByLabel('筛选字段').waitFor()
  await button('返回编辑').click()
  await back('江涛')
  await verifyDraft()
  assert.deepEqual(await snapshot(), before)
  process.stdout.write(JSON.stringify({ copy: copy.id, photo: photo.id, look: other.id }) + '\n')
  await manage.click()
  await send(url + '/' + look.id + '/images/' + result.id, undefined, 'DELETE')
  await back('江涛')
  await page.getByText('图片不可用', { exact: true }).waitFor()
  await pair(other.images[0], { id: '' })
  assert.equal(await draft.inputValue(), '未存文字')
  await page.getByRole('button', { name: other.name, pressed: true }).waitFor()
  assert.deepEqual((await send(controls)).media_calls, media_calls)
  assert.deepEqual((await send(controls)).calls, [])
} finally { await cleanup() }
