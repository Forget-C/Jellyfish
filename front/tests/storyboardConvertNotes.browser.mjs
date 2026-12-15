import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-legacy-', port: 5505, apiPort: 9505, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/legacy/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const names = Array.from({ length: 13 }, (_, i) => '角色' + (i + 1))
  const texts = ['东门。', '西门。', '南门。', '北门。', '正门。', '甲组。' + names.join('。') + '。']
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'legacy', project_id: project, title: '大屏', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcdef'[i], title: i === 5 ? '场记' : '工位' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('查看场次 · 场记').click()
  await button('提取对象').click()
  await page.getByRole('article', { name: '角色1 · 待确认' }).waitFor({ timeout: 10000 })
  const overview = () => send(path + '/cross-scene-objects' + query)
  assert.equal((await overview()).items.length, 13)
  const prior = await calls()
  await button('场次划分').click()
  const convert = async () => {
    await button('场次 6 操作').click()
    await page.getByRole('menuitem', { name: '转为说明' }).click({ timeout: 3000 })
    const dialog = page.getByRole('dialog', { name: '转为说明' })
    await dialog.getByText(/13 个候选/).waitFor()
    await dialog.getByText(/不保证恢复/).waitFor()
    await button('预览转换').click()
  }
  await convert()
  await button('撤回转换').click()
  await convert()
  await button('放弃修改').click()
  await convert()
  assert.equal((await overview()).items.length, 13)
  await button('确认修改').click()
  await button('查看场次 · 工位0').waitFor()
  await page.reload()
  const saved = await send(path + query)
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.scenes.map(item => item.id), [...'abcde'])
  assert.deepEqual(saved.source_notes[0].span, scenes[5].span)
  assert.equal((await overview()).items.length, 0)
  await button('场次划分').click()
  await button('说明 1 条').click()
  await button('说明 1 操作').click()
  await page.getByRole('menuitem', { name: '转为场次' }).click()
  await button('预览转换').click()
  await button('确认修改').click()
  await button('查看场次 · 工位0').waitFor()
  assert.equal((await send(path + query)).scenes.length, 6)
  assert.equal((await overview()).items.length, 0)
  assert.equal((await calls()).model_invocations, prior.model_invocations)
} finally {
  await cleanup()
}
