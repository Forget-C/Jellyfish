import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t29-', port: 28129, apiPort: 29129, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const [a, b] = await Promise.all([1, 2].map(() => device({ viewport: { width: 1440, height: 900 } })))
  const { send } = storyboardRequests(a, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '双窗口', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛' })
  const path = actors + '/' + actor.id
  const images = path + '/images'
  const browserImages = images.replace(api, origin)
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const open = async page => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(page, '江涛').click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const originals = new Map()
  const rows = async () => (await send(images)).items.filter(m => m.file_id)
  async function pair(...colors) {
    const gate = Promise.withResolvers()
    let ready = 0
    await Promise.all([a, b].map(async (page, i) => {
      await open(page)
      const color = colors[i]
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const chooser = page.waitForEvent('filechooser')
      await button(page, '上传档案照').click()
      await (await chooser).setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
      await page.getByRole('radio', { name: '正面', exact: true }).click()
      await page.route(browserImages, async route => {
        if (++ready === 2) gate.resolve()
        await gate.promise
        await route.continue()
      }, { times: 1 })
      const confirmed = page.waitForResponse(r => r.url() === browserImages && r.request().method() === 'POST')
      await button(page, '确认加入档案').click()
      const response = await confirmed
      assert.equal(response.status(), 201, await response.text())
      const { data } = await response.json()
      originals.set(data.file_id, buffer)
      console.log(i, color, response.status(), data.id, data.file_id)
    }))
    const list = await rows()
    assert.deepEqual(new Set(list.map(m => m.file_id)), new Set(originals.keys()))
    assert.equal(list.length, originals.size)
    assert.ok(list.every(m => m.view_angle === 'FRONT'))
    return list
  }
  function choices(list, main, ...defaults) {
    console.log(list.map(m => [m.id, m.view_angle, m.is_primary, m.is_view_default]))
    assert.deepEqual(list.filter(m => m.is_primary).map(m => m.id), [main.id])
    assert.deepEqual(list.filter(m => m.is_view_default).map(m => m.id).sort(), defaults.map(m => m.id).sort())
  }
  const first = await pair('red', 'green')
  const main = first.find(m => m.is_primary)
  choices(first, main, main)
  const all = await pair('blue', 'yellow')
  choices(all, main, main)
  const [x, y, z] = all.filter(m => m.id !== main.id)
  async function gallery(page) {
    await open(page)
    await button(page, '预览正面图片 ' + z.id).click()
    await button(page, '查看多角度图片').click()
  }
  async function change(page, member, control, status, method = 'PATCH') {
    const done = page.waitForResponse(r => r.url().split('?')[0] === browserImages + '/' + member.id && r.request().method() === method)
    await control.click()
    const result = await done
    console.log(page === a ? 'A' : 'B', method, member.id, result.status())
    assert.equal(result.status(), status, await result.text())
  }
  const select = (page, member, status) => change(page, member, button(page, '设为正面默认图 ' + member.id), status)
  await Promise.all([gallery(a), gallery(b)])
  await select(a, x, 200)
  await select(b, y, 409)
  await b.getByText(/设置视角默认图未能确认/).first().waitFor()
  choices(await rows(), main, x)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
