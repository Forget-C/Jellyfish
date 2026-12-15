import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { browserOutput, chapterDeliveryRuntime } from './browser-runtime.mjs'

const fixture = await browserOutput('jellyfish-sample-legacy-') + '/sample.mp4'
const { output, api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-sample-legacy-', port: 5547, apiPort: 9547,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture,
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const render = (path, color) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=' + color + ':s=160x90:d=0.5', '-frames:v', '1', path])
  render(fixture, 'red')
  render(output + '/media/costume.png', 'blue')
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), String(response.status()))
    const body = await response.json()
    return url === controls ? body : body.data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const query = '?project_id=canvas-project'
  const { id } = JSON.parse(readFileSync(process.env.CANVAS_TEST_LEGACY_COPY, 'utf8'))
  page.setDefaultTimeout(30000)
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const configure = page.url()
  const path = chapters + '/planning/storyboard-drafts/' + id
  const read = () => send(path + query)
  const cross = path + '/cross-scene-objects' + query
  const until = async predicate => {
    for (let i = 0; i < 90; i++) {
      if (await predicate()) return
      await delay(150)
    }
    assert.fail('未等到预期状态')
  }
  const overview = () => send(cross)
  const groups = rows => new Set(rows.map(item => item.candidate.kind + ':' + (item.story_id || item.candidate.id))).size
  const record = async stage => {
    const { items } = await overview()
    const counts = [items.length, groups(items), groups(items.filter(item => !item.adopted && !item.match_ids?.length && item.reason_code !== 'updated'))]
    console.log('STEP', stage, ...counts)
    return counts
  }
  const original = await read()
  assert.equal(original.scenes.length, 6)
  assert.deepEqual(await record('original'), [69, 66, 63])
  const last = original.scenes[5]
  const before = await overview()
  assert.equal(before.items.filter(row => row.scene_id === last.id && !row.adopted).length, 13)
  await button('场次划分').click()
  const convert = async () => {
    await button('场次 6 操作').click()
    await page.getByRole('menuitem', { name: '转为说明' }).click()
    await page.getByRole('dialog', { name: '转为说明' }).getByText(/13 个候选/).waitFor()
    await button('预览转换').click()
  }
  await convert()
  await button('撤回转换').click()
  assert.deepEqual((await overview()).items, before.items)
  await convert()
  await button('放弃修改').click()
  assert.deepEqual((await overview()).items, before.items)
  await convert()
  await button('确认修改').click()
  await button('原文与解释').click()
  const converted = await read()
  assert.equal(converted.scenes.length, 5)
  assert.deepEqual(converted.source_notes[0].span, last.span)
  const members = rows => rows.map(({ candidate, scene_id, task_id, image_file_id, adopted }) =>
    ({ candidate, scene_id, task_id, image_file_id, adopted }))
  assert.deepEqual(members((await overview()).items), members(before.items.filter(row => row.scene_id !== last.id)))
  assert.equal((await record('converted'))[0], 56)
  const text = [...original.raw_text].slice(last.span.start, last.span.end).join('')
  const explanation = text.split('。').find(line => line.includes('终端')).trim()
  await send(controls, { sample_division: {
    shooting_notes: [{ text: explanation, source_numbers: [1], scene_numbers: [1], kind: 'explicit' }],
  }, storyboard_release: 100 })
  await button('提炼解释').click()
  await page.getByRole('checkbox', { name: /终端|场记/ }).first().check()
  await button('开始提炼').click()
  await button('应用提炼结果').click()
  await until(async () => (await read()).shooting_notes[0]?.text === explanation)
  assert.deepEqual((await read()).contexts, converted.contexts)
  await page.goto(configure)
  const rows = (await overview()).items
  const selected = rows.filter(item => ['林渡', '工程师'].includes(item.candidate.name)
    && item.scene_id === converted.scenes[2].id)
  assert.equal(selected.length, 2)
  const prior = await read()
  await send(cross, { revision: prior.revision, expected_impact: prior.object_impact,
    decisions: Object.fromEntries(selected.map(({ candidate, task_id }) => [candidate.id, {
      task_id, story_id: candidate.id, asset_id: 'object-browser-character', image_file_id: 'object-browser-image',
    }])) })
  await page.reload()
  await button('全场对象管理').click()
  await button('归属依据有变化').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report)
  assert.deepEqual(await record('automatic'), [53, 52, 45])
  const { report } = await overview()
  console.log('STEP proposals', report.entries.filter(row => row.target).length,
    report.entries.filter(row => row.duplicate_of).length, report.entries.filter(row => row.reason === 'merged').length)
  assert.equal(report.entries.filter(row => row.reason === 'merged').length, 3)
  const matched = await read()
  const updates = (await overview()).items.filter(row => !row.adopted &&
    matched.contexts[row.scene_id]?.objects.some(obj => obj.id === row.candidate.id))
  const reviewed = await send(cross, { revision: matched.revision, expected_impact: matched.object_impact,
    decisions: Object.fromEntries(updates.map(({ candidate, task_id, story_id, scene_id }) => {
      const old = matched.contexts[scene_id].objects.find(obj => obj.id === candidate.id)
      return [candidate.id, { task_id, story_id, review_update: true, name: old.name, description: old.description,
        appearance_id: old.appearance_id, asset_id: old.asset_id, image_file_id: old.image_file_id }]
    })) })
  assert.deepEqual(reviewed.contexts[original.scenes[0].id].objects, original.contexts[original.scenes[0].id].objects)
  console.log('STEP current', (await overview()).report.entries.filter(row => row.target && !row.stale).length)
  await page.reload()
  await button('最近整理报告').click()
  await button('应用建议（2）').waitFor()
  const apply = page.waitForResponse(res => res.url().includes('/cross-scene-objects') && res.request().method() === 'POST')
  await button('应用建议（2）').click()
  const applied = (await (await apply).json()).data
  assert.deepEqual(await record('manual'), [53, 49, 45])
  const key = selected[0].candidate.id
  const state = await send(path + '/context' + query, { revision: applied.revision, scene_id: selected[0].scene_id,
    object_id: key, choices: { [key]: 'object-browser-character' }, expected_images: { [key]: 'object-browser-image' }, scope: 'object', object_action: 'refresh', object_description: '保留这项人工调整' }, 'PUT')
  const other = await device()
  other.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  await other.goto(page.url())
  const press = name => other.getByRole('button', { name, exact: true }).click({ timeout: 15000 })
  await press('接管编辑')
  await press('最近整理报告')
  await press('撤销上次整理')
  await other.getByText(/可恢复 1 项，跳过 1 项/).waitFor({ timeout: 5000 })
  await press('确认撤销')
  await until(async () => (await read()).revision > state.revision)
  await record('restored')
  const restored = await read()
  const [kept, reversed] = restored.contexts[selected[0].scene_id].objects
  assert.equal(kept.description, '保留这项人工调整')
  assert.equal(kept.story_id, applied.contexts[selected[0].scene_id].objects[0].story_id)
  assert.deepEqual(reversed, reviewed.contexts[selected[0].scene_id].objects[1])
  assert.deepEqual(restored.object_task_ids, converted.object_task_ids)
  assert.equal(kept.image_file_id, 'object-browser-image')
  const anchors = restored.contexts[original.scenes[0].id].objects
  const pending = (await overview()).items.filter(row => !row.adopted && ['林渡', '工程师', '异怪'].includes(row.candidate.name))
  const prepared = await send(cross, { revision: restored.revision, expected_impact: restored.object_impact,
    decisions: Object.fromEntries(pending.map(({ candidate, task_id, story_id }) => [candidate.id, {
      task_id, story_id: anchors.find(obj => obj.name === candidate.name)?.story_id || story_id || candidate.id,
    }])) })
  assert.deepEqual(prepared.object_task_ids, converted.object_task_ids)
  await other.goto(configure)
  await press('生成本场分镜')
  await other.getByRole('navigation', { name: '场次进度' }).getByText('已完成').first().waitFor()
  await press('分镜配置')
  await press('生成剩余分镜（4 场）')
  await other.getByRole('button', { name: '创建画布', exact: true }).waitFor()
  const canvasId = (await read()).canvas_id
  const calls = await send(controls)
  assert.deepEqual(calls.media_calls, [])
  await press('创建画布')
  await other.waitForURL('**/canvases/' + canvasId)
  await other.reload()
  await other.getByRole('button', { name: '对象参考' }).waitFor()
  const { document } = await send(studio + '/generation-canvases/' + canvasId + query)
  assert.equal(document.storyboard.shots.length, 15)
  assert.equal((await send(controls)).model_invocations, calls.model_invocations)
} finally {
  await cleanup()
}
