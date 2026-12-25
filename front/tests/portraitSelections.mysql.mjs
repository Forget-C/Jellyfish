import { rename } from "node:fs/promises"
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t08-', port: 28108, apiPort: 29108, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const reject = async (actor, member, data, status) => {
    const response = await page.request.patch(images(actor) + '/' + member.id, { data })
    assert.equal(response.status(), status, await response.text())
  }
  const slot = (await send(images(local))).items[0]
  await reject(local, slot, { is_primary: true }, 422)
  assert.deepEqual(await rows(local), [])
  const blank = await page.request.post(images(local), { data: { is_primary: true } })
  assert.equal(blank.status(), 422)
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
  const preview = member => button('预览侧面图片 ' + member.id).click()
  const gallery = async member => {
    await preview(member)
    await button('查看多角度图片').click()
  }
  const change = async (member, label, status = 200) => {
    const saved = page.waitForResponse(r => r.url().endsWith('/images/' + member.id) && r.request().method() === 'PATCH')
    await button(label).click()
    const response = await saved
    assert.equal(response.status(), status, await response.text())
  }
  await reopen(local)
  await gallery(a)
  const media = output + '/media'
  await rename(media, media + '-away')
  try {
    await change(a, '设为主图侧面图片 1', 409)
    await page.getByRole('dialog').getByText(/设置主图失败/).waitFor()
    await change(b, '设为侧面默认图 ' + b.id, 409)
    await page.getByRole('dialog').getByText(/设置视角默认图未能确认/).waitFor()
  } finally {
    await rename(media + '-away', media)
  }
} finally {
  await cleanup()
}
