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
  await button('继续沿用').click()
  const saved = await send(draft + '/context' + query, { scope: 'object', scene_id: 'a', revision: (await read()).revision,
    object_action: 'add', object_id: 'manual', object_kind: 'character', object_name: '手动角色',
    object_description: '人工资料', choices: { manual: 'object-browser-character' },
    expected_images: { manual: 'object-browser-image' }, object_span: { start: 3, end: 5 } }, 'PUT')
  await page.reload()
  await button('原文解释有更新').click()
  await page.getByText('当前方案仍沿用原版解释', { exact: true }).waitFor()
  assert.deepEqual((await read()).current_explanations.map(item => item.text), ['此处指姐姐'])
  await button('同步原文解释').click()
  await button('原文解释有更新').waitFor({ state: 'hidden' })
  await page.reload()
  await button('生成本场分镜').waitFor()
  const synced = await read()
  assert.equal(synced.explanations_updated, false)
  assert.deepEqual(synced.current_explanations, [])
  assert.deepEqual(synced.contexts, saved.contexts)
  assert.deepEqual(synced.scenes, saved.scenes)
  assert.deepEqual(synced.object_task_ids, saved.object_task_ids)
  assert.deepEqual(synced.runs, saved.runs)
  await button('重新提取').click()
  const updatedCalls = await observed('basis_extractions', 3)
  assert.deepEqual(updatedCalls[2].source_explanations, [])
  assert.deepEqual(updatedCalls[0].source_explanations, calls[0].source_explanations)
  assert.deepEqual(updatedCalls[1].source_explanations, calls[1].source_explanations)
  // 用户已打开预览后，编辑器外切换正文，旧预览不能继续应用。
  await button('重新提取').waitFor()
  await send(chapter, { source_explanations: [{ ...note, text: '此处指妹妹' }] }, 'PATCH')
  await page.reload()
  await button('原文解释有更新').click()
  await page.getByText(/此处指妹妹/).waitFor()
  await send(chapter, { raw_text: text + '换版。' }, 'PATCH')
  const rejected = page.waitForResponse(response => response.url().includes('/source-explanations'))
  await button('同步原文解释').click()
  assert.equal((await rejected).status(), 409)
  await page.reload()
  await button('生成本场分镜').waitFor()
  assert.equal(await button('原文解释有更新').count(), 0)
  const unchanged = await read()
  assert.equal(unchanged.raw_text, text)
  assert.deepEqual(unchanged.current_explanations, [])
  assert.deepEqual(unchanged.contexts, saved.contexts)
} finally {
  await cleanup()
}
