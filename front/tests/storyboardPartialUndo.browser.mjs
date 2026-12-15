import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-partial-undo-', port: 4838, apiPort: 8838, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/partial-undo/storyboard-drafts/' + id
  const query = '?project_id=' + project
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const parts = Array.from({ length: 18 }, (_, index) => '第' + String(index).padStart(2, '0') + '号旅客拿起旅行箱。')
  const source = parts.join('')
  const raw = source.repeat(2)
  const scenes = ['a', 'b'].map((id, n) => ({ id, title: id, span: { start: n * source.length, end: (n + 1) * source.length } }))
  await send(studio + '/chapters', { id: 'partial-undo', project_id: project, title: '行李', index: 0, raw_text: raw })
  let state = await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const change = async (scene_id, key, patch) => {
    state = await send(path + '/context' + query, { revision: state.revision, scene_id, object_id: key,
      choices: { [key]: null }, scope: 'object', ...patch }, 'PUT')
  }
  for (const scene of scenes) for (const text of parts) {
    const start = source.indexOf(text)
    await change(scene.id, 'new', { object_action: 'add', object_kind: 'character',
      object_name: scene.id + text.slice(0, 4), object_span: { start, end: start + text.length } })
  }
  const original = state.contexts.b.objects
  await page.request.post(api + '/test/runtime-controls', { data: { report_mode: 'numbered', organization_sources: { active: [] } } })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('全场对象管理').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await button('最近整理报告').click()
  const apply = page.waitForResponse(res => res.url().includes('/cross-scene-objects') && res.request().method() === 'POST')
  await button('应用建议（18）').click()
  state = (await (await apply).json()).data
  for (const obj of original.slice(0, 2)) await change('b', obj.id, { object_action: 'refresh', object_description: '人工保留' })
  await change('b', original[2].id, { scope: 'remove_object' })
  await page.reload()
  await button('最近整理报告').click()
  await button('撤销上次整理').click()
  await page.getByText(/可恢复 15 项，跳过 3 项/).waitFor()
  await button('确认撤销').click()
  await button('撤销上次整理').waitFor({ state: 'hidden' })
  const restored = (await send(path + query)).contexts.b.objects
  assert.deepEqual(restored.slice(2), original.slice(3))
  assert.ok(restored.slice(0, 2).every(item => item.description === '人工保留' && item.story_id))
  assert.equal((await calls()).organization_calls.length, 1)
} finally {
  await cleanup()
}
