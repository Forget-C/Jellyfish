import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t24-', port: 28124, apiPort: 29124, env: { CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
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
  const originals = new Map()
  async function add(color, label) {
    await reopen(local)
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
  const inspect = async (member, label) => {
    await reopen(local)
    await button('预览' + label + '图片 ' + member.id).click()
    await button('查看多角度图片').click()
    await button('移除档案照 ' + member.id).click({ timeout: 4000 })
    return page.getByRole('dialog', { name: '移除档案照', exact: true })
  }
  const confirm = async (dialog, status = 200) => {
    const result = page.waitForResponse(r => r.request().method() === 'DELETE')
    await dialog.getByRole('button', { name: '确认移除' }).click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
  }
  const ordinary = await inspect(b, '侧面')
  await ordinary.getByRole('button', { name: /取.*消/ }).click()
  assert.equal((await rows(local)).length, 4)
  await confirm(await inspect(b, '侧面'))
  await reopen(local)
  assert.deepEqual((await rows(local)).map(row => row.id).sort(), [front.id, alternative.id, a.id].sort())
} finally {
  await cleanup()
}
