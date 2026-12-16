import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-clues-', port: 4816, apiPort: 8816, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/clues/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const texts = ['台边摆着一把旧椅子。', '他举起旧椅子。', '窗外天亮。']
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'clues', project_id: project, title: '旧椅', index: 0, raw_text: raw })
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
  await page.getByText(/补分析跨场线索：舞台0、舞台1、舞台2/).waitFor({ timeout: 3000 })
  await button('批量提取对象').click()
  const modal = page.getByRole('dialog', { name: '批量提取对象' })
  await modal.getByText(/补分析跨场线索：舞台0、舞台1、舞台2/).waitFor()
  await modal.getByRole('button', { name: /取\s*消/ }).click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  await page.getByRole('article', { name: '旧椅子 · 待确认' }).waitFor({ timeout: 10000 })
  await page.waitForFunction(async url => Object.values((await (await fetch(url)).json()).data.object_task_statuses).filter(s => s === 'succeeded').length === 3, path.replace(api, '') + query)
  assert.deepEqual((await send(path + query)).object_clue_scope, [])
  const { clue_calls, clue_inputs } = await calls()
  assert.equal(clue_calls.length, 1)
  assert.deepEqual(clue_inputs.map(row => row.script_text).sort(), texts.slice().sort())
  assert.match(clue_inputs.find(row => row.sequence_id === 'a').chapter_clues[0].summary, /举椅/)
  assert.equal(clue_inputs.find(row => row.sequence_id === 'c').chapter_clues.length, 0)
  assert.deepEqual((await send(path + query)).scenes.map(row => row.span), scenes.map(row => row.span))
  const before = await calls()
  await send(studio + '/chapters/clues', { source_explanations: [{
    id: 'window', policy_version: 2, kind: 'explanation', source_version: createHash('sha256').update(raw).digest('hex'),
    excerpt: texts[2], start: scenes[2].span.start, end: raw.length, text: '窗外仍然是同一台终端所在的工位',
  }] }, 'PATCH')
  await page.reload()
  assert.deepEqual((await send(path + query)).explanation_update.scene_ids, ['c'])
  await button('原文解释有更新').click()
  await button('同步原文解释').click()
  await button('原文解释有更新').waitFor({ state: 'hidden' })
  await button('重新提取').waitFor()
  assert.equal((await calls()).model_invocations, before.model_invocations)
  await button('重新提取').click()
  for (let i = 0; i < 80 && (await calls()).clue_inputs.length < 4; i++) await page.waitForTimeout(150)
  const refreshed = await calls()
  assert.match(refreshed.clue_inputs.at(-1).chapter_clues[0].summary, /举椅/)
  assert.equal(refreshed.clue_calls.length, 2)
  assert.deepEqual(refreshed.clue_calls[1].chapter_scenes.map(item => item.scene_id), ['c'])
} finally {
  await cleanup()
}
