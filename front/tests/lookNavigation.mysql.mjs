import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a4-t23-', port: 25232, apiPort: 25233,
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
    id: crypto.randomUUID(), project_id: project.id, name: '江涛',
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
  await open()
  await button(other.name).click()
  await page.getByText(/实际演员 · 江涛/).waitFor()
  for (const name of ['工装夏季', '雨夜', '晚宴']) {
    await send(url + '/prepare', { name, request_id: crypto.randomUUID() })
  }
  await open()
  const search = page.getByRole('textbox', { name: '搜索套名' })
  await search.fill('冬季', { timeout: 3000 })
  assert.equal(await button('雨夜').count(), 0)
  await button(other.name).click()
  await search.clear()
  await page.getByRole('button', { name: other.name, pressed: true }).waitFor()
  console.log('selected', other.id)

  const row = name => page.getByRole('group', { name, exact: true })
  for (const [item, expected, file] of [[look, /常用.*2 张.*未记录/, files[0]], [other, /1 张.*江涛/, files[1]]]) {
    await row(item.name).waitFor({ timeout: 2000 })
    assert.match(await row(item.name).textContent(), expected)
    const image = row(item.name).locator('img')
    const src = await image.getAttribute('src')
    assert.ok(src.includes(item.images.find(i => i.is_primary).file_id))
    assert.deepEqual(await (await page.request.get(new URL(src, origin).href)).body(), file.buffer)
  }
  assert.match(await row('雨夜').textContent(), /0 张.*待制作/)
  console.log('thumbnails', look.id, other.id)

  const pending = async name => (await send(url + '?include_pending=true')).find(item => item.name === name)
  const generate = async name => send(url + '/' + (await pending(name)).id + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'FRONT',
  })
  const waitFor = async read => {
    for (let i = 0; i < 100; i++) {
      if (await read()) return
      await page.waitForTimeout(200)
    }
    assert.fail('未等到任务状态')
  }
  assert.deepEqual((await send(controls)).media_calls, [])
  const firstTask = await generate('晚宴')
  await waitFor(async () => (await pending('晚宴')).images.length === 1)
  await send(controls, { media_hold: true })
  try {
    const late = await generate('雨夜')
    await waitFor(async () => (await send(controls)).media_calls.length === 2)
    await open()
    await button('雨夜').click()
    assert.equal((await pending('雨夜')).tasks[0].task_id, late.task_id)
    assert.equal((await pending('晚宴')).tasks[0].task_id, firstTask.task_id)
    assert.match(await row('雨夜').textContent(), /生成中/)
    assert.match(await row('晚宴').textContent(), /生成成功/)
    await button('晚宴').click()
    console.log('tasks', firstTask.task_id, late.task_id)
  } finally {
    await send(controls, { media_hold: false })
  }
  await waitFor(async () => (await row('雨夜').textContent()).includes('生成成功'))
  const rain = await pending('雨夜')
  const dinner = await pending('晚宴')
  assert.equal(rain.images.length, 1)
  assert.notEqual(rain.images[0].file_id, dinner.images[0].file_id)
  assert.ok((await page.locator('figure img[alt="晚宴"]').getAttribute('src')).includes(dinner.images[0].file_id))
  assert.equal(await page.locator('figure img[alt="雨夜"]').count(), 0)
  console.log('files', rain.images[0].file_id, dinner.images[0].file_id)

  const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
  await draft.fill('保留未存的短发设定')
  await button('定妆照').click()
  await search.fill('冬季')
  await button(other.name).click()
  await page.keyboard.press('Escape')
  await button('定妆照').waitFor()
  await page.getByRole('button', { name: other.name, pressed: true }).waitFor()
  assert.equal(await draft.inputValue(), '保留未存的短发设定')
  const { tasks: _tasks, derived_from: _origin, ...confirmed } = other
  await send(url + '/' + other.id + '/remove', confirmed)
  await button('定妆照').click()
  await page.getByText('当前套已失效，请重新选择').waitFor({ timeout: 4000 })
  assert.equal(await page.getByRole('button', { name: look.name, exact: true, pressed: true }).count(), 0)
  await button('雨夜').click()
  await page.getByRole('button', { name: '雨夜', pressed: true }).waitFor()
  await page.keyboard.press('Escape')
  await button('定妆照').waitFor()
  await page.getByRole('button', { name: '雨夜', pressed: true }).waitFor()
  assert.equal(await draft.inputValue(), '保留未存的短发设定')
  assert.equal((await send(entity)).description, role.description)
  assert.equal((await send(controls)).media_calls.length, 2)
  assert.deepEqual((await send(controls)).calls, [])
  console.log('returned', rain.id, 'removed', other.id)
} finally {
  await cleanup()
}
