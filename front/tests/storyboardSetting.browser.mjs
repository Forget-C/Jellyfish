import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-setting-', port: 4819, apiPort: 8819, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/setting/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const members = [
    { kind: 'scene', name: '车间', excerpt: '车间顶灯闪烁。', description: '普通顶灯闪烁' },
    { kind: 'scene', name: '工位', excerpt: '工位另有围挡。', description: '车间内有围挡的独立布景' },
    { kind: 'prop', name: '无人机', excerpt: '无人机界面和键条亮起。', description: '界面和实体键条亮起，带投掷装置' },
    { kind: 'prop', name: '投掷装置', excerpt: '投掷装置脱离机身。', description: '可脱离无人机' },
  ]
  const control = await page.request.post(api + '/test/runtime-controls', { data: { group_members: members } })
  assert.ok(control.ok())
  const texts = ['甲组。' + members.map(item => item.excerpt).join('') + '激光扫过，从过道奔向侧门。']
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'setting', project_id: project, title: '车间', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abc'[i], title: '舞台' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('提取对象').click()
  for (const member of members) {
    const card = page.getByRole('article', { name: member.name + ' · 待确认' })
    await card.waitFor({ timeout: 7000 })
    assert.ok(await card.getByRole('button', { name: '选用', exact: true }).isEnabled())
  }
  const { items } = await send(path + '/cross-scene-objects' + query)
  assert.equal(items.length, members.length)
  assert.equal(new Set(items.map(row => row.story_id ?? row.candidate.id)).size, members.length)
  for (const { candidate } of items) {
    assert.equal(raw.slice(candidate.span.start, candidate.span.end), candidate.excerpt)
    assert.equal(candidate.description, members.find(item => item.name === candidate.name).description)
  }
  const { extraction_instruction } = await calls()
  assert.match(extraction_instruction, /独立操作或脱离/)
  assert.match(extraction_instruction, /独立布景/)
  assert.match(extraction_instruction, /移动路线/)
} finally {
  await cleanup()
}
