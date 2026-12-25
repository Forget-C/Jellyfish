import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t25-', port: 28125, apiPort: 29125, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
  const library = await create(null)
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const identities = studio + '/projects/' + project.id + '/story-identities'
  const originalIdentities = await send(identities)
  const originals = new Map()
  async function add(color, label, actor = local) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    originals.set(data.file_id, buffer)
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  const front = await add('red', '正面')
  const alternative = await add('green', '正面')
  const a = await add('blue', '侧面')
  const b = await add('yellow', '侧面')
  const start = async (actor = local) => {
    await reopen(actor)
    if (page.viewportSize().width < 768) await page.getByRole('tab', { name: '图片', exact: true }).click()
    await button('查看多角度图片').click()
    await button('批量操作').click({ timeout: 5000 })
  }
  const pick = photo => page.getByRole('checkbox', { name: '选择档案照 ' + photo.id, exact: true }).check()
  const initial = await rows(local)
  await reopen(local)
  await button('预览侧面图片 ' + a.id).click()
  assert.equal(await button('预览侧面图片 ' + a.id).getAttribute('aria-pressed'), 'true')
  await button('查看多角度图片').click()
  await button('批量操作').click()
  await pick(front)
  await button('退出批量').click()
  await button('批量操作').click()
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 0)
  assert.deepEqual(await rows(local), initial)
  await page.setViewportSize({ width: 375, height: 768 })
  await start()
  await pick(alternative)
  await pick(b)
  await button('批量校正视角').click({ timeout: 4000 })
  await page.getByRole('menuitem', { name: '背面' }).click()
  await page.getByText('已选 2 张，可执行 2 张，受限 0 张').waitFor({ timeout: 3000 })
  await button('逐项核对').focus()
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: /1 \/ 2/ }).waitFor()
  assert.ok(await page.getByRole('heading', { name: /1 \/ 2/ }).evaluate(node => node === document.activeElement))
  assert.ok(await page.getByRole('dialog', { name: /图片集合/ }).evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  const include = page.getByRole('checkbox', { name: '校正视角', exact: true })
  await include.uncheck()
  await button('下一张').click()
  await button('上一张').click()
  assert.equal(await include.isChecked(), false)
  await include.check()
  await button('返回总览').click()
  assert.ok(await button('逐项核对').evaluate(node => node === document.activeElement))
  await button('调整选择').click()
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 2)
  await button('批量校正视角').click()
  await page.getByRole('menuitem', { name: '背面' }).click()
  await button('确认校正').click()
  await page.getByText('#' + b.id + ' · 已校正').waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  await start()
  const current = await rows(local)
  for (const photo of [alternative, b]) assert.equal(current.find(item => item.id === photo.id).view_angle, 'BACK')
  for (const photo of [front, a]) assert.deepEqual(current.find(item => item.id === photo.id), initial.find(item => item.id === photo.id))
  await pick(b)
  await pick(a)
  await button('移除所选').click()
  await button('查看明细').click()
  await page.getByText('移除后此视角无默认图').waitFor()
  const other = await device({ viewport: { width: 1280, height: 800 } })
  const { send: concurrent } = storyboardRequests(other, api + '/test/runtime-controls')
  const role = await concurrent(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
    references: [{ role: 'identity', source_kind: 'actor', source_id: local.id,
      source_image_id: a.id, file_id: a.file_id, view_angle: 'LEFT' }],
  })
  console.log(project.id, role.id)
  const statuses = []
  page.on('response', response => {
    if (response.request().method() === 'DELETE') statuses.push(response.status())
  })
  await button('确认移除').click()
  await page.getByText(/长期参考.*林渡/).waitFor()
  await page.getByText('#' + b.id + ' · 已移除').waitFor()
  assert.deepEqual(statuses, [200, 409])
  await start()
  await pick(a)
  await button('移除所选').click()
  await page.getByText(/长期参考.*林渡/).waitFor()
  assert.ok(await button('确认移除').isDisabled())
  await page.getByRole('button', { name: /取.*消/ }).click()
  await button('批量操作').click()
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 0)
  await pick(front)
  await page.getByRole('dialog', { name: /图片集合/ }).getByRole('button', { name: '关闭', exact: true }).last().click()
  await button('返回').last().click()
  await button('江涛').waitFor({ timeout: 5000 })
  await start()
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 0)
  const controls = api + '/test/runtime-controls'
  await pick(front)
  await button('移除所选').click()
  await page.getByText(/主图将改为/).waitFor()
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  const denied = page.waitForResponse(r => r.request().method() === 'DELETE')
  await button('确认移除').click()
  assert.equal((await denied).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await rows(local), current.filter(item => item.id !== b.id))
  const last = await add('purple', '正面', library)
  await start(library)
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 0)
  await pick(last)
  await button('移除所选').click()
  await page.getByText(/最后一张可用档案照/).waitFor()
  await button('确认移除').click()
  await page.getByText('#' + last.id + ' · 已移除').waitFor()
  await reopen(library)
  assert.deepEqual(await rows(library), [])
  await reopen(local)
  const age = page.getByRole('textbox', { name: '外观年龄' })
  await age.fill('二十岁')
  await button('查看多角度图片').click()
  await button('批量操作').click()
  await pick(front)
  await reopen(local)
  await button('恢复本机草稿').click({ timeout: 6000 })
  await page.locator('input[value="二十岁"]').waitFor({ timeout: 6000 })
  assert.equal(await age.inputValue(), '二十岁')
  await button('查看多角度图片').click()
  await button('批量操作').click()
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 0)
  assert.deepEqual(await send(identities), originalIdentities)
  assert.deepEqual(await rows(local), current.filter(item => item.id !== b.id))
  assert.deepEqual((await send(studio + '/entities/character/' + role.id)).references, role.references)
  for (const photo of [front, alternative, a, b, last]) {
    const path = studio + '/files/' + photo.file_id
    const detail = await send(path)
    assert.equal(detail.usage_count, photo === a ? 2 : photo === b || photo === last ? 0 : 1)
    assert.deepEqual(Object.keys(detail.projects), photo === last ? [] : [project.id])
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), originals.get(photo.file_id))
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
