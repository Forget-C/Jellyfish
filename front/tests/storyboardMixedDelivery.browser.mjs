import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-mixed-delivery-', port: 4930, apiPort: 8930,
  env: { CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const id = crypto.randomUUID()
  const path = studio + '/chapters/mixed/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const controls = api + '/test/runtime-controls'
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    const result = await response.json()
    return url === controls ? result : result.data
  }
  const read = () => send(path + query)
  const parts = ['甲组。阿玉。小春。起身。', '乙组。门边。', '甲组。转身。', '尾声。']
  const text = parts.join('')
  let end = 0
  const scenes = parts.map((value, index) => ({ id: 's' + index, title: '场景' + index, selected: index !== 3,
    span: { start: end, end: end += value.length }, predecessor_id: index === 2 ? 's0' : null }))
  await send(studio + '/chapters', { id: 'mixed', project_id: 'canvas-project', index: 0, title: '合影', raw_text: text })
  const config = { source_version: createHash('sha256').update(text).digest('hex'), stage: 'configure', name: '混合交付' }
  const initial = await send(path + query, { ...config, revision: 0, scenes: [scenes[0], { ...scenes[1],
    span: { start: parts[0].length, end: text.length } }] }, 'PUT')
  await send(path + query, { ...config, revision: initial.revision, scenes }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('button', { name: /^混合交付/ }).click()
  await button('提取对象').click()
  const panel = page.getByRole('region', { name: '对象参考', exact: true })
  await panel.getByText('待采用 3').waitFor()
  await button('筛选').click()
  await page.getByLabel('全部类型').click()
  await page.getByText('人物', { exact: true }).last().click()
  await page.getByRole('combobox', { name: '全部类型', expanded: false }).waitFor()
  await page.keyboard.press('Escape')
  await panel.getByLabel('选择小春').uncheck()
  await panel.getByLabel('选择起身').uncheck()
  await button('确认采用').click()
  await panel.getByRole('tab', { name: '已采用 1' }).waitFor()
  await button('原文与解释').click()
  await button('添加').click()
  await page.getByRole('menuitem', { name: '添加全章解释' }).click()
  await page.getByLabel('解释内容').fill('保持侧光')
  await button('保存共享解释').click()
  await button('保存共享解释').waitFor({ state: 'hidden' })
  await button('返回对象').click()
  await button('查看场次 · 场景1').click()
  await button('添加对象').click()
  const detail = page.getByRole('region', { name: '对象详情', exact: true })
  await detail.getByLabel('本场名称').fill('守门人')
  await detail.getByLabel('本场描述').fill('戴灰帽')
  await detail.getByRole('button', { name: '添加并采用' }).click()
  await button('查看守门人详情').waitFor()
  await button('查看场次 · 场景2').click()
  await button('更换模型').click()
  await button('viduq2').click()
  await button('改选 · 场景2 · viduq2 · 单独设置').waitFor()
  await send(controls, { pause_worker: true })
  await button('查看生成明细').click()
  await page.getByText('立即生成（2 场） · 场景0、场景1').waitFor()
  await page.getByText('授权等待（1 场） · 场景2', { exact: true }).waitFor()
  const sent = page.waitForResponse(res => res.url().includes('/generate?') && res.ok())
  await button('生成分镜（3 场）').click()
  const queued = (await (await sent).json()).data
  assert.deepEqual(queued.waiting_scene_ids, ['s2'])
  assert.deepEqual(queued.runs.map(item => item.scene_id), ['s0', 's1'])
  await send(controls, { pause_worker: false, storyboard_release: 100 })
  await button('创建画布').waitFor({ timeout: 30000 })
  const ready = await read()
  assert.deepEqual(ready.waiting_scene_ids, [])
  assert.deepEqual(ready.runs.map(item => item.scene_id), ['s0', 's1', 's2'])
  assert.ok(ready.runs.every(run => run.review_status === 'passed'))
  assert.ok(ready.runs[2].continuity.text)
  const received = (await send(controls)).group_designs
  assert.equal(received.length, 3)
  for (const [i, run] of ready.runs.entries()) {
    const input = received.find(item => item.script_text === parts[i])
    assert.deepEqual(input.shooting_notes, run.shooting_notes)
    assert.equal(input.shooting_notes[0].text, '保持侧光')
    assert.deepEqual(input.objects.map(item => item.name), [['阿玉'], ['守门人'], []][i])
    assert.equal(input.video_timing?.model_id ?? null, i === 2 ? 'story-video-model' : null)
  }
  const manual = received.find(item => item.script_text === parts[1]).objects[0]
  assert.equal(manual.manual_scene_id, 's1')
  assert.equal(manual.excerpt, '')
  assert.equal(manual.description, '戴灰帽')
  const address = page.url()
  await button('创建画布').click()
  const canvas = '**/canvases/' + ready.canvas_id
  await page.waitForURL(canvas)
  await page.goto(address)
  await page.waitForURL(canvas)
  const { document } = await send(studio + '/generation-canvases/' + ready.canvas_id + query)
  const { shots, objects, origins } = document.storyboard
  assert.deepEqual(document.storyboard.scenes.map(item => item.task_id), [...ready.runs.map(item => item.task_id), null])
  assert.equal(document.cards.filter(card => card.type === 'content.basis' && card.text === text).length, 1)
  assert.ok(document.cards.some(card => card.text === '保持侧光'))
  assert.equal(objects.length, 2)
  const guard = objects.find(item => item.object_id === manual.id)
  assert.deepEqual(origins[guard.description_card_id].manual_scene_ids, ['s1'])
  assert.deepEqual(shots.slice(0, 2).map(item => item.model_card_ids), [[], []])
  assert.ok(shots.every(item => item.estimated_seconds > 0))
  assert.equal(shots[2].segments.length, 1)
  assert.deepEqual(document.cards.filter(card => card.type === 'model.video').map(card => card.model_id), ['story-video-model'])
  assert.equal((await send(studio + '/chapters/mixed/canvases' + query)).pagination.total, 1)
  const final = await send(controls)
  assert.equal(final.group_designs.length, 3)
  assert.deepEqual(final.media_calls, [])
} finally { await cleanup() }
