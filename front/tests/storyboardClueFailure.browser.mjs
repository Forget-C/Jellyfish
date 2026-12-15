import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-fallback-', port: 4818, apiPort: 8818, env: { CANVAS_TEST_CONTEXT: '1' },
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
  const control = fail_clues => page.request.post(api + '/test/runtime-controls', { data: { fail_clues } })
  await control(true)
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('分析或提取没有完成')
  }
  await until(async () => Object.values((await send(path + query)).object_task_statuses).filter(s => s === 'succeeded').length === 3)
  const before = await send(path + query)
  await page.reload()
  await button('全章线索分析未完成 · 重试').waitFor({ timeout: 4000 })
  assert.equal((await calls()).clue_inputs.length, 3)
  await page.getByText('模型请求结果未核实，重试可能重复计费，请确认后再重试', { exact: true }).waitFor({ timeout: 3000 })
  assert.equal((await calls()).clue_calls.length, 1)
  await control(false)
  await button('全章线索分析未完成 · 重试').click()
  await until(async () => (await calls()).clue_calls.length === 2)
  await button('全章线索分析未完成 · 重试').waitFor({ state: 'hidden' })
  assert.deepEqual((await send(path + query)).object_task_ids, before.object_task_ids)
  await button('重新提取').click()
  await page.getByRole('article', { name: '旧椅子 · 待确认' }).waitFor({ timeout: 10000 })
  assert.equal((await calls()).clue_calls.length, 2)
  assert.equal((await calls()).clue_inputs.length, 4)
  assert.deepEqual((await send(path + query)).scenes.map(row => row.span), scenes.map(row => row.span))
} finally {
  await cleanup()
}
