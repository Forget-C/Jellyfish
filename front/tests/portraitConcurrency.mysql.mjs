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
  // 校正兼任主图的成员，另一窗口按原视角设默认必须失败。
  await Promise.all([gallery(a), gallery(b)])
  await button(a, '校正视角 ' + main.id).click()
  await change(a, main, a.getByRole('menuitem', { name: '侧面', exact: true }), 200)
  await select(b, main, 409)
  const corrected = await rows()
  choices(corrected, main, main, x)
  assert.equal(corrected.find(m => m.id === main.id).view_angle, 'LEFT')

  await Promise.all([gallery(a), gallery(b)])
  await button(b, '校正视角 ' + y.id).click()
  await button(a, '移除档案照 ' + x.id).click()
  const next = [y, z].sort((one, two) => one.id - two.id)[0]
  const dialog = a.getByRole('dialog', { name: '移除档案照', exact: true })
  await dialog.getByText('视角默认图将改为 #' + next.id).waitFor()
  await change(a, x, button(dialog, '确认移除'), 200, 'DELETE')
  await change(b, y, b.getByRole('menuitem', { name: '侧面', exact: true }), 409)
  choices(await rows(), main, main, next)

  await Promise.all([open(a), gallery(b)])
  await a.getByRole('textbox', { name: '体型', exact: true }).fill('高瘦')
  const remaining = next.id === y.id ? z : y
  const saved = a.waitForResponse(r => r.url() === path.replace(api, origin) && r.request().method() === 'PATCH')
  await Promise.all([button(a, '保存设定').click(), select(b, remaining, 200)])
  assert.equal((await saved).status(), 200)
  await open(b)
  assert.equal(await b.getByRole('textbox', { name: '体型', exact: true }).inputValue(), '高瘦')
  assert.equal((await send(path)).build, '高瘦')
  await button(b, '预览侧面图片 ' + main.id).waitFor()
  const final = await rows()
  choices(final, main, main, remaining)
  assert.deepEqual(final.map(m => [m.id, m.file_id]).sort(), all.filter(m => m.id !== x.id).map(m => [m.id, m.file_id]).sort())
  for (const member of all) {
    const file = studio + '/files/' + member.file_id
    const detail = await send(file)
    assert.deepEqual(Object.keys(detail.projects), [project.id])
    assert.deepEqual(await (await b.request.get(file + '/download')).body(), originals.get(member.file_id))
    assert.equal(detail.usage_count, member.id === x.id ? 0 : 1)
    if (member.id !== x.id) {
      assert.ok(detail.asset_locations.some(item => item.asset_id === actor.id && item.image_id === member.id))
      assert.equal((await b.request.delete(file + '?project_id=' + project.id)).status(), 409)
    }
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
