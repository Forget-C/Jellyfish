import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-source-basis-', port: 5507, apiPort: 9507, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const control = api + '/test/runtime-controls'
  const chapter = studio + '/chapters/basis'
  const query = '?project_id=canvas-project'
  const draft = chapter + '/storyboard-drafts/' + randomUUID()
  const text = '甲组。阿玉。乙组。阿玉。'
  const source_version = createHash('sha256').update(text).digest('hex')
  const note = { id: 'hero', policy_version: 2, source_version, start: 3, end: 5, excerpt: '阿玉', text: '此处指姐姐' }
  let windowId
  page.on('request', request => { windowId = request.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(draft + query)
  const observed = async (key, count) => {
    for (let i = 0; i < 150; i++) {
      const calls = (await (await page.request.get(control)).json())[key]
      if (calls?.length === count) return calls
      await delay(100)
    }
    assert.fail(key)
  }
  await send(studio + '/chapters', { id: 'basis', project_id: 'canvas-project', title: '同名', index: 0,
    raw_text: text, source_explanations: [note, { ...note, id: 'ignored', kind: 'normal' }] })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await page.getByRole('button', { name: '画布', exact: true }).waitFor()
  await send(control, { pause_worker: true })
  await send(draft + '/analysis' + query, { revision: 0, stage: 'division', scenes: [], source_version })
  await send(chapter, { source_explanations: [] }, 'PATCH')
  await send(control, { pause_worker: false })
  const [division] = await observed('basis_divisions', 1)
  assert.equal(division.script_text, text)
  assert.deepEqual(division.source_explanations.map(item => item.text), ['此处指姐姐'])
  const scenes = [{ id: 'a', title: '甲组', span: { start: 0, end: 6 } }, { id: 'b', title: '乙组', span: { start: 6, end: 12 } }]
  await send(draft + query, { revision: (await read()).revision, stage: 'configure', source_version, scenes }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('生成本场分镜').waitFor()
  await send(draft + '/object-batch' + query, { revision: (await read()).revision, request_id: randomUUID(),
    targets: { a: null, b: null } })
  const calls = await observed('basis_extractions', 2)
  assert.deepEqual(calls.find(input => input.script_text === '甲组。阿玉。').source_explanations.map(item => item.text), ['此处指姐姐'])
  assert.deepEqual(calls.find(input => input.script_text === '乙组。阿玉。').source_explanations, [])
  await page.reload()
  await button('分镜配置').waitFor()
  await button('原文解释有更新').click()
  await page.getByText('当前方案仍沿用原版解释', { exact: true }).waitFor()
  const second = await send(chapter + '/storyboard-drafts/' + randomUUID() + query, {
    revision: 0, stage: 'configure', source_version, scenes,
  }, 'PUT')
  assert.deepEqual(second.current_explanations, [])
  assert.deepEqual((await read()).current_explanations.map(item => item.id), ['hero'])
} finally {
  await cleanup()
}
