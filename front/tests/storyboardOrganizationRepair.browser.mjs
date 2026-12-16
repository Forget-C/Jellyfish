import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-org-preview-', port: 5820, apiPort: 9820, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/org-preview/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const names = Array(5).fill('工程师')
  const sources = Object.fromEntries(names.map((name, index) => {
    const excerpt = name + '左眉有疤，负责调试设备。'
    return ['甲组。' + index + excerpt, [{ kind: 'character', name, excerpt, description: '左眉有疤' }]]
  }))
  const texts = Object.keys(sources)
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'repair' })
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'org-preview', project_id: project, title: '交接', index: 0, raw_text: raw })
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
  await button('提取所选（5 场）').click()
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

  const keys = original.items.map(item => item.candidate.id)
  const { organization_calls, repairs, organization_evidence, repair_tools } = await calls()
  assert.equal(organization_calls.length, 1)
  assert.deepEqual(repair_tools, ['read_organization_scene'])
  assert.equal(organization_evidence.length, 2)
  assert.equal(organization_evidence[1].context.text, texts[4])
  assert.deepEqual(organization_evidence[1].members.map(item => item.id), [keys[4]])
  assert.equal(repairs?.length, 2)
  const { usage } = await send(api + '/api/v1/film/tasks/' + original.report.id + '/result')
  assert.equal(usage.stages.initial.requests, 1)
  assert.equal(usage.stages.semantic.corrections, 2)
  assert.equal(usage.stages.semantic.requests, 2)
  assert.equal(usage.stages.tool.requests, 2)
  assert.equal(usage.stages.semantic.tools, 2)
  assert.equal(usage.plan.requests, (await calls()).model_invocations)
  assert.deepEqual(repairs[0].issues.map(issue => issue.id), keys.slice(3))
  assert.deepEqual(repairs[1].issues.map(issue => issue.id), keys.slice(4))
  assert.deepEqual(original.report.preview.map(entry => entry.story), [...Array(4).fill(keys[0]), keys[4]])
  assert.equal(original.report.preview[4].reason, 'ambiguity')
} finally {
  await cleanup()
}
