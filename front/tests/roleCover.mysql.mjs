import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t19-', port: 28119, apiPort: 29119, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan', 'lime', 'gold', 'pink'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90, 100, 110, 120].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const actors = await Promise.all(['江涛', '吴凡'].map(name => send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name,
  })))
  const tasks = api + '/api/v1/film/tasks'
  const profiles = () => Promise.all([entity, ...actors.map(actor => studio + '/entities/actor/' + actor.id)]
    .map(path => send(path + '/images')))

  const before = await send(tasks)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await click('林渡')
    await click('定妆照')
  }
  page.setDefaultTimeout(8000)
  const home = origin + '/projects/' + project.id + '?tab=roles'
  const card = page.locator('article').filter({ hasText: '林渡' })
  await page.goto(home)
  await card.getByText('未选角 · 0 套造型').waitFor()
  await card.getByText('暂无封面').waitFor()
  await open()
  const batches = [['工装', files.slice(0, 3)], ['晚宴', files.slice(3)]]
  for (const [i, [name, batch]] of batches.entries()) {
    await click('新建定妆照')
    await page.getByRole('textbox', { name: '套名' }).fill(name)
    await page.getByLabel('上传图片', { exact: true }).setInputFiles(batch)
    await page.getByText('已上传，尚未应用', { exact: true }).nth(batch.length - 1).waitFor()
    await page.getByRole('radio', { name: '侧面' }).last().check()
    await click('保存定妆照')
    await page.getByRole('button', { name, pressed: true }).waitFor()
    if (i) continue
    const actor = actors[i]
    await page.getByRole('button', { name: '记录实际演员' }).first().click()
    await page.getByRole('radio', { name: actor.name, exact: true }).check()
    await click('确认记录')
    await page.getByText('实际演员 · ' + actor.name, { exact: true }).waitFor()
  }
} finally { await cleanup() }
