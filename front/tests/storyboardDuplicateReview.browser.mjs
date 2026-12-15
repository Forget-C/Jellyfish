import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-dup-review-', port: 4836, apiPort: 8836, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/dup-review/storyboard-drafts/' + id
  const query = '?project_id=' + project
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const actor = (excerpt, description = '左眉有疤') => ({ kind: 'character', name: '林渡', excerpt, description })
  const sources = {
    '甲组。林渡提箱。林渡继续提箱。': [actor('林渡提箱。'), actor('林渡继续提箱。', '身穿蓝衣')],
    '甲组。林渡放下箱子。': [actor('林渡放下箱子。')],
    '甲组。林渡举手。林渡继续举手。': [actor('林渡举手。'), actor('林渡继续举手。', '换上外套')],
  }
  const texts = Object.keys(sources)
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'empty' })
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'dup-review', project_id: project, title: '交接', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcde'[i], title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  await until(async () => (await calls()).organization_calls?.length === 1)
  const overview = () => send(path + '/cross-scene-objects' + query)
  await until(async () => (await overview()).report)
  const original = await overview()
  const saved = await send(path + '/cross-scene-objects' + query, { revision: original.revision,
    decisions: Object.fromEntries(original.items.slice(0, 2).map((item, index) => [item.candidate.id,
      { story_id: item.candidate.id, task_id: item.task_id,
        asset_id: index ? 'costume-character' : 'object-browser-character',
        image_file_id: index ? 'costume-image' : 'object-browser-image' }])) })
  await controls({ report_mode: 'duplicates' })
  await page.reload()
  await button('全场对象管理').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report?.id !== original.report.id)
  await page.reload()
  await button('最近整理报告').click()
  const report = page.getByRole('region', { name: '最近整理报告' })
  await report.getByRole('button', { name: '核对重复对象' }).click({ timeout: 3500 })
  const dialog = page.getByRole('dialog', { name: '核对重复对象' })
  await dialog.getByText('身穿蓝衣', { exact: true }).first().waitFor()
  const ref = dialog.getByRole('radio', { name: '使用第 2 张参考图' })
  await ref.check()
  await dialog.getByRole('button', { name: /取.*消/ }).click()
  assert.deepEqual((await send(path + query)).contexts.a.objects, saved.contexts.a.objects)
  await report.getByRole('button', { name: '核对重复对象' }).click()
  await ref.check()
  await dialog.getByRole('textbox', { name: '整合后描述' }).fill('左眉有疤，蓝衣')
  const request = page.waitForRequest(req => req.url().includes('/resolve-duplicate'))
  await button('确认整合').click()
  const body = (await request).postDataJSON()
  await until(async () => (await send(path + query)).contexts.a.objects.length === 1)
  await page.reload()
  await button('最近整理报告').waitFor()
  const after = (await send(path + query)).contexts.a
  assert.equal(after.objects[0].id, saved.contexts.a.objects[0].id)
  assert.equal(after.objects[0].image_file_id, 'costume-image')
  assert.equal(after.objects[0].description, '左眉有疤，蓝衣')
  assert.deepEqual(after.merged_sources[after.objects[0].id], ['林渡继续提箱。'])
  const stale = await page.request.post(path + '/resolve-duplicate' + query, {
    headers: { 'X-Storyboard-Window': windowId }, data: { ...body, description: '旧决定' },
  })
  assert.equal(stale.status(), 409)
  assert.deepEqual((await send(path + query)).contexts.a, after)
  await button('最近整理报告').click()
  await button('撤销上次整理').click()
  await button('确认撤销').click()
  await button('撤销上次整理').waitFor({ state: 'hidden' })
  assert.deepEqual((await send(path + query)).contexts.a.objects, saved.contexts.a.objects)
} finally {
  await cleanup()
}
