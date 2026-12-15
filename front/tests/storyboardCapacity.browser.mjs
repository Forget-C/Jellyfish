import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-capacity-', port: 4839, apiPort: 8839, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_INPUT_TOKENS: '4200' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/capacity/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const texts = Array.from({ length: 9 }, (_, i) =>
    '甲组。' + (i === 1 ? '雨伞。' : i === 3 ? '长伞。' : '') + '地点' + i + '。' + (i === 3 ? '雨声。'.repeat(2200) : '') +
    (i % 4 === 0 ? '左眉有疤的旅客' + i + '。' : '') + '门口保安' + i + '。')
  const actor = (name, excerpt) => ({ kind: 'character', name, excerpt, description: name })
  const setup = await page.request.post(api + '/test/runtime-controls', { data: { report_mode: 'pairs',
    organization_sources: Object.fromEntries(texts.map((text, i) => [text, [
      ...(i % 4 ? [] : [actor('旅客' + i, '左眉有疤的旅客' + i + '。')]),
      ...(i === 1 ? [{ ...actor('雨伞', '雨伞。'), kind: 'prop' }] : []),
      ...(i === 3 ? [{ ...actor('长伞', '长伞。'), kind: 'prop' }] : []),
      actor('保安', '门口保安' + i + '。'),
    ]])) } })
  assert.ok(setup.ok())
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'capacity', project_id: project, title: '快递', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 's' + i, title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（9 场）').click()
  await page.getByRole('article', { name: '旅客0 · 待确认' }).waitFor()
  await button('全场对象管理').click()
  await button('最近整理报告').click({ timeout: 20000 })
  const report = page.getByRole('region', { name: '最近整理报告' })
  const { organization_calls } = await calls()
  assert.ok(organization_calls.length > 1)
  const { items, report: result } = await send(path + '/cross-scene-objects' + query)
  assert.equal(result.entries.find(row => row.name === '雨伞').reason, 'unrelated')
  assert.equal(result.entries.find(row => row.name === '长伞').reason, 'capacity')
  const travelers = items.filter(row => row.candidate.name.startsWith('旅客'))
  assert.equal(travelers.length, 3)
  assert.ok(travelers.every(item => item.story_id && item.story_id === travelers[0].story_id))
  const guards = items.filter(row => row.candidate.name === '保安')
  assert.equal(new Set(guards.map(row => row.story_id || row.candidate.id)).size, 9)
  for (const batch of organization_calls) {
    for (const scene of batch.scene_context) assert.equal(scene.text, texts[Number(scene.scene.slice(1))])
    for (const item of batch.organization_members) {
      assert.ok(batch.scene_context.find(row => row.scene === item.scene).text.includes(item.excerpt))
    }
  }
  await report.getByText('容量不足，未处理', { exact: true }).first().waitFor({ timeout: 3000 })
} finally {
  await cleanup()
}
