import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-unquoted-', port: 4816, apiPort: 8816,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
let editor
const request = async (url, method = 'GET', body) => {
  const headers = { 'Content-Type': 'application/json' }
  if (editor) headers['X-Storyboard-Window'] = editor
  const response = await fetch(url, { method, headers, body: JSON.stringify(body) })
  assert.ok(response.ok, response.status + ' ' + await response.clone().text())
  return (await response.json()).data
}
try {
  const parts = ['甲组。阿玉。小夏。', '乙组。窗。窗。', '尾声。']
  const text = parts.join('')
  const chapters = studio + '/chapters'
  await request(chapters, 'POST', { id: 'objects', project_id: 'canvas-project', index: 0, title: '手动对象', raw_text: text })
  const query = '?project_id=canvas-project'
  let end = 0
  const scenes = parts.map((part, i) => ({ id: 's' + i, title: '第' + (i + 1) + '场', selected: i !== 2,
    span: { start: end, end: end += part.length } }))
  for (const batch of [true, false]) {
    editor = undefined
    const id = crypto.randomUUID()
    const path = chapters + '/objects/storyboard-drafts/' + id
    const read = () => request(path + query)
    const wait = async (url, ready) => {
      for (let i = 0; i < 120; i++) {
        const data = await request(url)
        if (ready(data)) return data
        await delay(150)
      }
      assert.fail('等待任务超时')
    }
    const draft = await request(path + query, 'PUT', { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(text).digest('hex') })
    await request(path + '/object-batch' + query, 'POST', { revision: draft.revision, targets: { s0: null }, request_id: crypto.randomUUID() })
    const review = path + '/cross-scene-objects' + query
    const rows = await wait(review, data => data.items.length === 2)
    const actor = rows.items.find(item => item.candidate.name === '阿玉')
    const story = actor.candidate.id
    await request(review, 'POST', { revision: rows.revision, decisions: { [story]: { task_id: actor.task_id,
      story_id: story, asset_id: 'object-browser-character', image_file_id: 'object-browser-image' } } })
    const page = await device()
    page.setDefaultNavigationTimeout(30000)
    page.on('request', req => { editor = req.headers()['x-storyboard-window'] || editor })
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=objects&draft=' + id + '&step=configure&scene=s1')
    await button('添加对象').click()
    const detail = page.getByRole('region', { name: '对象详情' })
    await detail.getByLabel('本场名称').fill('小玉')
    await detail.getByLabel('本场描述').fill('换上雨衣')
    await detail.getByLabel('移动到分组').click()
    await page.getByRole('button', { name: /阿玉.*首见第 1 场/ }).click()
    const confirm = button('添加并采用')
    assert.ok(await confirm.isEnabled())
    await confirm.click()
    const selected = page.getByRole('article', { name: '小玉 · 已采用' })
    await selected.getByRole('button', { name: '选用', exact: true }).click()
    await button('选择换装参考').click()
    await button('确认选用').click()
    await selected.getByRole('img', { name: '小玉已选参考图' }).waitFor()
    await button('查看小玉详情').click()
    assert.equal(await detail.getByRole('region', { name: '本场原文' }).textContent(), parts[1])
    assert.equal(await button('定位依据').count(), 0)
    assert.equal(await detail.getByRole('mark').count(), 0)
    const [yu] = (await read()).contexts.s1.objects
    assert.equal(yu.manual_scene_id, 's1')
    assert.equal(yu.span, null)
    assert.equal(yu.excerpt, '')
    assert.equal(yu.story_id, story)
    const list = await request(review)
    assert.equal(list.items.find(row => row.candidate.id === yu.id).candidate.span, null)
    await button('返回对象列表').click()
    const addObject = async (kind, name, description, span, asset) => {
      const key = crypto.randomUUID()
      await request(path + '/context' + query, 'PUT', {
        revision: (await read()).revision, scope: 'object', scene_id: 's1', object_action: 'add', object_id: key,
        object_kind: kind, object_name: name, object_description: description, object_span: span,
        choices: { [key]: asset ? 'object-browser-character' : null },
        expected_images: asset ? { [key]: 'object-browser-image' } : {},
      })
    }
    await addObject('prop', '铜杯', '杯口有裂痕')
    await addObject('character', '路人', '戴眼镜', null, true)
    await addObject('scene', '后窗', '暗红窗框', { start: 5, end: 7 })
    const saved = await read()
    const [, cup, passerby, window] = saved.contexts.s1.objects
    await request(path + '/video-model' + query, 'PUT', { revision: saved.revision, model_id: 'story-video-model' })
    for (const scene_id of batch ? [undefined] : ['s1', 's0']) {
      await request(path + '/generate' + query, 'POST', { revision: (await read()).revision, scene_id })
      const result = await wait(path + query, data => data.runs.length && data.runs.every(run =>
        run.status === 'failed' || run.review_status === 'passed'))
      assert.ok(result.runs.every(run => run.status === 'succeeded'), JSON.stringify(result.runs.map(r => [r.status, r.error])))
    }
    const received = (await (await fetch(api + '/test/runtime-controls')).json()).group_designs
    const design = received.find(row => row.objects.some(obj => obj.id === cup.id))
    assert.ok(design)
    assert.equal(design.objects.find(obj => obj.id === cup.id).manual_scene_id, 's1')
    assert.equal(design.objects.find(obj => obj.id === cup.id).excerpt, '')
    const result = await read()
    assert.equal(result.runs.length, 2)
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=objects&draft=' + id + '&step=progress')
    await button('创建画布').click()
    await page.waitForURL('**/canvases/' + result.canvas_id)
    const { document } = await request(studio + '/generation-canvases/' + result.canvas_id + query)
    const { objects, origins, shots, scenes: delivered } = document.storyboard
    const card = id => document.cards.find(c => c.id === id)
    const byObject = id => objects.find(row => row.object_id === id)
    assert.equal(objects.length, 4)
    assert.ok(!objects.some(row => card(row.description_card_id).name === '小夏'))
    assert.equal(delivered[2].task_id, null)
    assert.equal(delivered[2].shot_ids.length, 0)
    assert.match(document.display_titles['card:' + delivered[2].card_id], /未生成/)
    assert.deepEqual(shots.map(row => row.object_ids), [[story], [story]])
    assert.deepEqual(shots.map(row => row.segments[0].object_ids), [[story], [story]])
    assert.deepEqual(shots.map(row => row.reference_uses.map(ref => ref.object_id)), [[story], [story]])
    const shared = byObject(story)
    assert.deepEqual(origins[shared.description_card_id].manual_scene_ids, ['s1'])
    assert.deepEqual(origins[shared.description_card_id].sources.map(entry => entry.excerpt), ['阿玉。'])
    assert.equal(card(shots[1].reference_overrides[story]).image_binding.file_id, 'costume-image')
    const coat = document.cards.find(c => c.text === '换上雨衣')
    assert.deepEqual(origins[coat.id].sources, [])
    assert.deepEqual(origins[coat.id].manual_scene_ids, ['s1'])
    assert.deepEqual(origins[coat.id].applicability.shot_ids, [shots[1].shot_id])
    for (const item of [cup, passerby]) {
      const row = byObject(item.id)
      assert.equal(card(row.description_card_id).text, item.description)
      for (const id of [row.description_card_id, row.reference_card_id]) {
        assert.deepEqual(origins[id].sources, [])
        assert.deepEqual(origins[id].manual_scene_ids, ['s1'])
        assert.ok(document.edges.filter(edge => edge.source_card === id).every(edge => edge.target_card === row.reference_card_id))
      }
    }
    const image = card(byObject(passerby.id).reference_card_id).image_binding
    assert.equal(image.file_id, 'object-browser-image')
    assert.deepEqual(origins[image.source.card_id].sources, [])
    assert.deepEqual(origins[image.source.card_id].manual_scene_ids, ['s1'])
    assert.equal(origins[byObject(window.id).description_card_id].sources[0].start, parts[0].length + 5)
    await page.close()
  }
  console.log('Unquoted manual objects passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
