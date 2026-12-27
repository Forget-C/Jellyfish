import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a4-t37-', port: 25372, apiPort: 25373,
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
  const configure = async () => {
    await open()
    await button('定妆照').click()
    await button(other.name).click()
    await button('生成定妆照').click()
  }
  await configure()
  await page.getByLabel('本次附加要求').fill('保留雨滴')
  await page.getByLabel('本次造型说明').fill('袖口卷起')
  await configure()
  await button('恢复生成设置').click()
  await button('恢复生成设置').waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('本次附加要求').inputValue(), '保留雨滴')
  assert.equal(await page.getByLabel('本次造型说明').inputValue(), '袖口卷起')
  // 模拟相同定位下的历史角度，不得把失效角度默认为正面或保留部分勾选。
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => localStorage[key].includes('袖口卷起'))
    const saved = JSON.parse(localStorage.getItem(key))
    localStorage.setItem(key, JSON.stringify({ ...saved, angles: ['RIGHT', 'FRONT'] }))
  })
  await configure()
  await button('恢复生成设置').click({ timeout: 3000 })
  await button('恢复生成设置').waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('本次附加要求').inputValue(), '保留雨滴')
  assert.equal(await page.getByLabel('本次造型说明').inputValue(), '袖口卷起')
  const angles = page.getByRole('group', { name: '本次生成角度' })
  assert.equal(await angles.getByRole('checkbox', { checked: true }).count(), 0)
  await page.getByText('旧视角已不可用，请重新选择。').waitFor()
  assert.equal(await button('生成').last().isDisabled(), true)
  await angles.getByRole('checkbox', { name: '侧面' }).press('Space')
  await page.getByText('旧视角已不可用，请重新选择。').waitFor({ state: 'hidden' })
  assert.deepEqual((await send(controls)).media_calls, [])
  await button('取消').last().click()
  await configure()
  await page.getByLabel('本次附加要求').waitFor()
  assert.equal(await button('恢复生成设置').count(), 0)
  console.log('settings restored and cancelled')
  await open()
  await button(other.name).click()
  await page.getByText(/实际演员 · 江涛/).waitFor()
  const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
  await draft.fill('本机角色设定')
  await open()
  await button('恢复本机草稿').click()
  await page.getByRole('button', { name: other.name, pressed: true }).waitFor({ timeout: 3000 })
  assert.equal(await draft.inputValue(), '本机角色设定')
  console.log('restored', role.id, other.id)
  await button('定妆照').click()
  await button('编辑定妆照').click()
  const name = page.getByRole('textbox', { name: '套名', exact: true })
  const costume = await send(studio + '/entities/costume', {
    id: crypto.randomUUID(), project_id: project.id, name: '大衣',
  })
  const result = await page.request.post(studio + '/files/upload', { multipart: { file: files[0] } })
  const file = (await result.json()).data.id
  const member = await send(studio + '/entities/costume/' + costume.id + '/images', { file_id: file, view_angle: 'FRONT' })
  await button('参考服装').click()
  await page.getByRole('dialog').last().getByText('项目资源', { exact: true }).click()
  await page.getByLabel('选择参考资源 大衣', { exact: true }).click()
  await button('正面 #' + member.id).click()
  await button('应用参考').click()
  await name.fill('本机冬季')
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const { send: remote } = storyboardRequests(peer)
  await remote(url + '/' + other.id, { name: '另一端冬季', expected: { name: other.name } }, 'PATCH')
  const changed = (await remote(url)).find(item => item.id === other.id)
  assert.equal(changed.name, '另一端冬季')
  assert.deepEqual(changed.references, [])
  await peer.goto(home, { timeout: 60000 })
  await peer.getByRole('button', { name: '林渡', exact: true }).click()
  await peer.getByRole('button', { name: '定妆照', exact: true }).click()
  await peer.getByRole('button', { name: '另一端冬季', exact: true }).click()
  await peer.getByRole('button', { name: '编辑定妆照' }).waitFor()
  assert.equal(await peer.getByText('恢复套内草稿').count(), 0)
  assert.equal(await peer.getByText('本机角色设定', { exact: false }).count(), 0)
  assert.equal(await peer.getByText('恢复本机草稿').count(), 0)
  await open()
  await button('定妆照').click()
  await button('另一端冬季').click()
  await button('恢复套内草稿').waitFor()
  await send(controls, { subject: ['default', 'admin'], unavailable_projects: [project.id] })
  try {
    const paused = page.waitForResponse(response => new URL(response.url()).pathname === new URL(url).pathname && response.status() === 503)
    await button('恢复套内草稿').click()
    await paused
    await page.getByText('暂时无法恢复本机草稿，请重新打开核实').waitFor({ timeout: 3000 })
    assert.equal(await name.count(), 0)
  } finally { await send(controls, { subject: ['default', 'admin'] }) }
  await send(controls, { subject: ['other', 'admin'] })
  try {
    const denied = page.waitForResponse(response => new URL(response.url()).pathname === new URL(url).pathname && response.status() === 404)
    await button('恢复套内草稿').click()
    await denied
    assert.equal(await name.count(), 0)
  } finally { await send(controls, { subject: ['default', 'admin'] }) }
  await open()
  await button('定妆照').click()
  await button('另一端冬季').click()
  await send(controls, { unavailable_media_key: 'files/' + file + '.png' })
  try {
    await button('恢复套内草稿').click()
    await page.getByText('暂时无法恢复本机草稿，请重新打开核实').waitFor({ timeout: 3000 })
    assert.equal(await name.count(), 0)
  } finally { await send(controls, { unavailable_media_key: null }) }
  await button('恢复套内草稿').click({ timeout: 3000 })
  await page.getByText('定妆照已变化，请核对后重试。').waitFor()
  assert.equal(await name.inputValue(), '本机冬季')
  await button('核对后保存').click()
  await page.getByRole('button', { name: '本机冬季', pressed: true }).waitFor()
  assert.equal((await send(url)).find(item => item.id === other.id).name, '本机冬季')
  assert.equal((await send(url)).find(item => item.id === other.id).references[0].file_id, file)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), files[0].buffer)
  console.log('resolved', other.id, file)
  assert.equal((await send(entity)).description, role.description)
  await page.getByRole('button', { name: look.name, pressed: false }).click()
  // 先记录主图目标，重开后再提交。
  const target = look.images.find(image => !image.is_primary)
  await page.locator('img[src*="' + target.file_id + '"]').first().waitFor()
  await button('新建空套').click()
  await page.getByRole('textbox', { name: '新套名称' }).fill('已建空套')
  await open()
  await button('定妆照').click()
  await button('恢复新套草稿').click({ timeout: 3000 })
  assert.equal(await page.getByRole('textbox', { name: '新套名称' }).inputValue(), '已建空套')
  await button('保存待制作套').click()
  await button('已建空套').waitFor()
  await page.getByRole('button', { name: look.name, pressed: false }).click()
  await button('设为主图').click()
  await page.getByRole('group', { name: look.name, exact: true }).locator('img[src*="' + target.file_id + '"]').waitFor()
  await button('返回档案照').click()
  await button('恢复本机草稿').click()
  await button('返回').click()
  await page.getByText(/新建定妆照.*定妆照主图.*已生效/).waitFor({ timeout: 3000 })
  await button('继续编辑').click()
  assert.equal(await draft.inputValue(), '本机角色设定')
  await button('返回').click()
  await button('放弃修改并离开').click()
  await button('林渡').waitFor()
  assert.equal((await send(entity)).description, role.description)
  const latest = await send(url + '?include_pending=true')
  assert.ok(latest.some(item => item.name === '已建空套'))
  assert.ok(latest.find(item => item.id === look.id).images.some(image => image.id === target.id && image.is_primary))
  await open()
  assert.equal(await button('恢复本机草稿').count(), 0)
  await draft.fill('保存退出')
  await button('返回').click()
  await button('保存并离开').click()
  await button('林渡').waitFor()
  assert.equal((await send(entity)).description, '保存退出')
  console.log('left', target.id)
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.deepEqual((await send(controls)).calls, [])
  console.log('zero generation before explicit submit')

  await open()
  await draft.fill('本次试用紫色发梢')
  await button('定妆照').click()
  await button('已建空套').click()
  await button('生成定妆照').click()
  await button('预览提示词').click()
  const prompt = page.getByLabel('最终提示词')
  assert.ok(!(await prompt.inputValue()).includes('紫色发梢'))
  await button('带入未存角色设定').click({ timeout: 3000 })
  await prompt.filter({ hasText: '紫色发梢' }).waitFor()
  const planned = await prompt.inputValue()
  const [response] = await Promise.all([
    page.waitForResponse(result => result.url().includes(role.id + '/looks/') && result.url().endsWith('/tasks')),
    button('生成').last().click(),
  ])
  assert.ok(response.ok(), await response.text())
  assert.ok(response.request().postDataJSON().expected_render_id)
  const { task_id } = (await response.json()).data
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  await button('返回档案照').click()
  assert.equal(await draft.inputValue(), '本次试用紫色发梢')
  // 主动带入的文字属于任务依据，之后的新输入只属于本机。
  await draft.fill('未提交的黑色发带')
  await peer.goto(home, { timeout: 60000 })
  await peer.getByRole('button', { name: '林渡', exact: true }).click()
  const peerDraft = peer.getByRole('textbox', { name: '角色设定', exact: true })
  await peerDraft.click({ trial: true })
  assert.equal(await peerDraft.inputValue(), '保存退出')
  assert.equal(await peer.getByText('恢复本机草稿').count(), 0)
  const published = await remote(url + '?include_pending=true')
  const shared = published.find(item => item.id === other.id)
  assert.equal(shared.name, '本机冬季')
  assert.equal(shared.references[0].file_id, file)
  const received = published.find(item => item.name === '已建空套').tasks[0]
  assert.equal(received.task_id, task_id)
  assert.equal(received.generation.execution_prompt, planned)
  assert.ok(!JSON.stringify(published).includes('未提交的黑色发带'))
  assert.equal(await draft.inputValue(), '未提交的黑色发带')
  console.log('peer read', shared.name, shared.references[0].file_id, received.task_id)
  await peer.close()
  await button('返回').click()
  await page.getByText(/定妆照生成任务已生效/).waitFor()
  await button('放弃修改并离开').click()
  await open()
  assert.equal(await draft.inputValue(), '保存退出')
  assert.equal((await send(entity)).description, '保存退出')
  const task = (await send(url + '?include_pending=true')).find(item => item.name === '已建空套').tasks[0]
  assert.equal(task.task_id, task_id)
  assert.equal(task.generation.execution_prompt, planned)
  const { media_calls, calls } = await send(controls)
  assert.equal(media_calls.length, 1)
  assert.equal(media_calls[0].body.prompt, planned)
  assert.deepEqual(calls, [])
  console.log('explicit generation only', task_id, task.generation.file_id)
} finally {
  await cleanup()
}
