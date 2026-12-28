import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { tabTo } from './personLayouts.mjs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t33-', port: 28133, apiPort: 29133, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id: project.id })
  const controls = api + '/test/runtime-controls'
  const reopen = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button('江涛').click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const admin = ['default', 'admin']
  const change = (params = {}) => send(controls, { subject: admin, ...params })
  const actor = actors + '/' + local.id
  const client = (await device()).request
  await reopen()
  page.setDefaultTimeout(7000)
  const name = page.getByRole('textbox', { name: '名称', exact: true })
  await name.fill('未存私稿')
  await change({ subject: null })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('暂时无法核实资格，本机输入已保留。').waitFor()
  await name.waitFor({ state: 'hidden', timeout: 3000 })
  await change()
  await page.getByRole('button', { name: /重\s*试/ }).first().click()
  const restore = button('恢复本机草稿')
  await restore.waitFor()
  assert.equal(await name.inputValue(), '江涛')
  await restore.click()
  await page.locator('input[value="未存私稿"]').waitFor()
  await reopen()
  await restore.waitFor()
  await change({ denied_projects: [project.id] })
  await restore.click()
  await page.getByText('当前项目不可访问，已保留本机稿。').waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /江涛|未存私稿/)
  await change()
  await reopen()
  await restore.waitFor()
  const roles = studio + '/entities/character'
  const role = roles + '/' + (await send(roles, { id: crypto.randomUUID(), name: '林渡', project_id: project.id })).id
  const file = id => studio + '/files/' + id
  const upload = async color => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('上传档案照').click()])
    const response = page.waitForResponse(r => r.url().endsWith('/files/upload'))
    await chooser.setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
    const { data } = await (await response).json()
    await page.getByText('正面', { exact: true }).last().click()
    await page.getByRole('dialog').locator('img[src*="' + data.id + '"]').last().evaluate(img => img.decode())
    return { id: data.id, buffer }
  }
  const confirm = async (status, keyboard = false) => {
    const submit = page.getByRole('dialog').locator('.ant-modal-footer button.ant-btn-primary:not(.ant-btn-loading)')
    await submit.waitFor()
    assert.equal((await submit.innerText()).trim(), '确认加入档案')
    if (keyboard) await tabTo(page, submit)
    const [result] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST', { timeout: 15000 }),
      keyboard ? page.keyboard.press('Enter') : submit.click(),
    ])
    assert.equal(result.status(), status, await result.text())
    console.log('confirm', status)
    return (await result.json()).data
  }
  const red = await upload('red')
  const accepted = page.waitForRequest(r => r.url().endsWith('/images') && r.method() === 'POST')
  const member = await confirm(201)
  const receipt = (await accepted).postDataJSON()
  assert.ok(receipt.request_id)
  await button('预览正面图片 ' + member.id).waitFor()
  await reopen()
  const blue = await upload('blue')
  const snapshot = () => Promise.all([tasks, actor, actor + '/images', role, file(red.id), file(blue.id)].map(path => send(path)))
  const before = await snapshot()
  await change({ read_only: true })
  await confirm(403)
  const replay = await client.post(actor + '/images', { data: receipt })
  assert.equal(replay.status(), 403, await replay.text())
  assert.ok(!(await replay.text()).includes(red.id))
  console.log('replay', receipt.request_id, replay.status())
  await confirm(403, true)
  await change()
  await reopen()
  await button('预览正面图片 ' + member.id).waitFor()
  assert.deepEqual(await snapshot(), before)
  const openRole = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('默认演员 · 未选角').waitFor()
  }
  const denyTwice = async (action, method) => {
    await change({ denied_actions: ['update'] })
    for (let i = 0; i < 2; i++) {
      const pending = page.waitForResponse(r => r.url().includes(new URL(role).pathname) && r.request().method() === method)
      await button(action).click()
      const result = await pending
      console.log(action, result.status())
      assert.equal(result.status(), 403, await result.text())
    }
    await change()
    await openRole()
    assert.deepEqual(await snapshot(), before)
  }
  await openRole()
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await denyTwice('保存选角', 'PUT')
  await button('选择参考主体').click()
  await page.locator('.ant-segmented').getByText('项目资源', { exact: true }).click()
  await page.getByRole('combobox', { name: '参考主体类别' }).click()
  await page.locator('.ant-select-item-option').getByText('演员', { exact: true }).click()
  await button('选择参考资源 江涛').click()
  await page.locator('.reference-picture .ant-image').click()
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await button('正面 #' + member.id).click()
  await denyTwice('保存长期参考', 'PATCH')
  await change({ subject: ['default', 'member'], denied_projects: [project.id] })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await page.getByText('当前项目不可访问，已保留本机稿。').waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /江涛|林渡|未存私稿/)
  assert.equal(await page.locator('img[src*="' + red.id + '"]').count(), 0)
  assert.equal((await client.get(actor)).status(), 403)
  assert.equal((await client.get(file(red.id) + '/download')).status(), 404)
  await change({ subject: ['default', 'reader'] })
  await reopen()
  await button('预览正面图片 ' + member.id).waitFor()
  assert.equal(await restore.count(), 0)
  assert.doesNotMatch(await page.locator('body').innerText(), /未存私稿/)
  assert.equal((await send(actor)).name, '江涛')
  assert.equal((await send(role)).default_actor_id, null)
  assert.deepEqual((await send(role)).references, [])
  assert.ok((await send(file(red.id))).asset_locations.some(row => row.asset_id === local.id && row.image_id === member.id))
  assert.deepEqual(await (await client.get(file(red.id) + '/download')).body(), red.buffer)
  await change()
  await reopen()
  await restore.waitFor()
  await button('预览正面图片 ' + member.id).waitFor()
  assert.deepEqual(await snapshot(), before)
  for (const item of [red, blue]) {
    const detail = await send(file(item.id))
    assert.equal(detail.usage_count, item === red ? 1 : 0)
    assert.deepEqual(await (await client.get(file(item.id) + '/download')).body(), item.buffer)
    console.log(project.id, local.id, item.id, detail.usage_count)
  }
} finally {
  await cleanup()
}
