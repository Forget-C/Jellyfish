import { editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a12-', port: 15112, apiPort: 18112,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const bytes = new Map()
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const character = await create('character', '林渡')
  const role = entities + 'character/' + character.id
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const actor = await create('actor', '江涛', null)
  const gallery = entities + 'actor/' + actor.id + '/images'
  const profile = async color => {
    const file = await picture(color, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    const member = await send(gallery, { file_id, view_angle: 'FRONT' })
    return { file_id, role: 'identity', source_kind: 'actor', source_id: actor.id,
      source_image_id: member.id, view_angle: 'FRONT' }
  }
  const first = await profile('orange')
  const chosen = await profile('cyan')
  const next = await profile('pink')
  const cancelled = await profile('yellow')
  const stale = await profile('green')
  const image = ref => gallery + '/' + ref.source_image_id
  const read = async () => (await send(looks))[0]
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
  }
  const picker = async () => {
    await button('参考主体').click()
    await page.getByLabel('选择参考资源 江涛', { exact: true }).click()
    await button('正面 #' + chosen.source_image_id).waitFor()
  }
  const card = ref => page.locator('.reference-picture').filter({ has: button('正面 #' + ref.source_image_id) })
  await open()
  await button('编辑定妆照').click()
  await picker()
  assert.match(await card(first).innerText(), /主图/)
  assert.match(await card(first).innerText(), /视角默认/)
  assert.doesNotMatch(await card(chosen).innerText(), /视角默认|主图/)
  await card(cancelled).locator('.ant-image').click()
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  assert.equal(await button('应用参考').isDisabled(), true)
  await button('正面 #' + cancelled.source_image_id).click()
  await button('返回编辑').click()
  assert.deepEqual((await read()).references, [])
  const remove = async ref => {
    const { review } = await send(image(ref) + '/removal')
    return page.request.delete(image(ref) + '?review=' + review)
  }
  assert.ok((await remove(cancelled)).ok())
  await picker()
  await button('正面 #' + chosen.source_image_id).click()
  await button('应用参考').click()
  await button('保存定妆照').click()
  await button('编辑定妆照').waitFor()
  await open()
  await page.getByText('参考主体 · 正面 #' + chosen.source_image_id).waitFor()
  assert.deepEqual((await read()).references, [chosen])
  assert.deepEqual((await read()).images, look.images)
  await send(image(next), { is_primary: true, is_view_default: true,
    expected_choice: { file_id: next.file_id, view_angle: 'FRONT',
      primary: first.source_image_id, view_default: first.source_image_id },
  }, 'PATCH')
  await button('编辑定妆照').click()
  await picker()
  assert.match(await card(next).innerText(), /主图/)
  assert.match(await card(next).innerText(), /视角默认/)
  assert.equal(await button('正面 #' + chosen.source_image_id).getAttribute('aria-pressed'), 'true')
  assert.deepEqual((await read()).references, [chosen])
  assert.deepEqual(await (await page.request.get(studio + '/files/' + chosen.file_id + '/download')).body(), bytes.get(chosen.file_id))
  assert.equal((await remove(chosen)).status(), 409)
  assert.equal((await page.request.delete(studio + '/files/' + chosen.file_id)).status(), 409)
  await assert.rejects(editLook(send, looks + '/' + look.id, { references: [cancelled] }), /^AssertionError.*400/)
  await button('正面 #' + stale.source_image_id).click()
  await button('应用参考').click()
  await send(image(stale), { file_id: first.file_id }, 'PATCH')
  const saving = page.waitForResponse(r => r.url().endsWith('/looks/' + look.id) && r.request().method() === 'PATCH')
  await button('保存定妆照').click()
  assert.equal((await saving).status(), 400)
  await page.getByText('参考图片已失效，请移除或重新选择').waitFor()
  assert.deepEqual((await read()).references, [chosen])
  await picker()
  assert.equal(await button('正面 #' + stale.source_image_id).getAttribute('aria-pressed'), 'false')
  await button('正面 #' + stale.source_image_id).click()
  await button('应用参考').click()
  await button('保存定妆照').click()
  await button('编辑定妆照').waitFor()
  assert.deepEqual((await read()).references, [chosen, { ...stale, file_id: first.file_id }])
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(look.id, chosen)
} finally {
  await cleanup()
}
