import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-delivery-repair-', port: 4718, apiPort: 8718,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const project = 'canvas-project', chapter = 'repair-chapter'
const excerpt = '阿青进门。阿青换装。阿青离场。尾声。'
let editorWindow
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...(editorWindow && { 'X-Storyboard-Window': editorWindow }) }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
try {
  await request(`${studio}/chapters`, 'POST', { id: chapter, project_id: project, index: 0, title: '码头', raw_text: excerpt })
  const page = await device()
  const base = studio + '/chapters/' + chapter
  const query = '?project_id=' + project
  const create = page.getByRole('button', { name: '创建画布', exact: true })
  const scenes = ['开场', '转场', '离场'].map((title, i) => ({
    id: 'scene-' + i, title, selected: i !== 1, span: { start: i * 5, end: i * 5 + 5 },
  }))
  const until = async (url, ready) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const data = await request(url)
      if (ready(data)) return data
      await delay(150)
    }
    assert.fail('等待任务超时 ' + url)
  }
  const control = body => request(api + '/test/runtime-controls', 'POST', body)
  const pendingId = crypto.randomUUID()
  const pending = base + '/storyboard-drafts/' + pendingId
  const prepared = await request(pending + query, 'PUT', { revision: 0, name: '跨场核对',
    stage: 'configure', source_version: createHash('sha256').update(excerpt).digest('hex'),
    scenes: scenes.map(scene => ({ ...scene, selected: true })) })
  const extract = targets => request(pending + '/object-batch' + query, 'POST', {
    revision: prepared.revision, request_id: crypto.randomUUID(), targets,
  })
  await extract({ 'scene-0': null, 'scene-2': null })
  await until(pending + '/cross-scene-objects' + query, data => data.items.length === 2)
  await control({ pause_worker: true })
  await extract({ 'scene-1': null })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + pendingId + '&step=configure&cross=1')
  await page.getByLabel('选择开场 · 阿青').check()
  await page.getByLabel('选择离场 · 阿青').check()
  await page.getByRole('button', { name: '身份操作' }).click()
  await page.getByRole('menuitem', { name: '关联为同一身份' }).click()
  await control({ pause_worker: false })
  await page.getByLabel('选择转场 · 阿青').waitFor()
  assert.ok(await page.getByLabel('选择开场 · 阿青').isChecked())
  await page.getByText('同一身份 · 开场、离场', { exact: true }).first().waitFor()
  const source = page.getByLabel('选择开场 · 阿青')
  const dependent = page.getByRole('article', { name: '离场 · 阿青' })
  const single = page.getByRole('button', { name: '确认采用（1）' })
  await source.uncheck()
  assert.ok(await single.isDisabled())
  assert.ok(!await source.isChecked())
  await dependent.getByRole('button', { name: '定位身份来源' }).click()
  await source.and(page.locator(':focus')).waitFor()
  await source.check()
  assert.ok(await page.getByRole('button', { name: '确认采用（2）' }).isEnabled())
  await source.uncheck()
  await dependent.getByLabel('离场 · 阿青的故事身份').click()
  await page.getByText('独立身份', { exact: true }).last().click()
  assert.ok(await single.isEnabled())
  await source.check()
  await page.getByRole('button', { name: '身份操作' }).click()
  await page.getByRole('menuitem', { name: '关联为同一身份' }).click()
  await page.getByRole('button', { name: '确认采用（2）' }).click()
  await page.getByRole('button', { name: '确认采用', exact: true }).click()
  await page.getByText('已采用 2 · 待核对 1', { exact: true }).waitFor()
  const result = await request(pending + query)
  assert.equal(result.contexts['scene-2'].objects[0].story_id, result.contexts['scene-0'].objects[0].id)
  assert.equal(result.contexts['scene-1']?.objects?.length ?? 0, 0)
  const linkedId = crypto.randomUUID()
  const sequence = '起身。转身。站定。'
  await request(studio + '/chapters', 'POST', { id: 'linked', project_id: project, index: 1, title: '承接', raw_text: sequence })
  const linked = studio + '/chapters/linked' + '/storyboard-drafts/' + linkedId
  const all = scenes.map((scene, i) => ({ ...scene, span: { start: i * 3, end: i * 3 + 3 }, selected: true, predecessor_id: i === 1 ? 'scene-0' : null }))
  const plan = { stage: 'configure', source_version: createHash('sha256').update(sequence).digest('hex') }
  const started = await request(linked + query, 'PUT', { ...plan, revision: 0, name: '承接暂存', scenes: all })
  const design = await request(linked + '/video-model' + query, 'PUT', { revision: started.revision, model_id: null })
  await request(linked + '/generate' + query, 'POST', { revision: design.revision })
  const done = await until(linked + query, data => data.runs.length === 3 && data.runs.every(run => run.review_status === 'passed'))
  await request(linked + '/temporary-edits' + query, 'PUT', { revision: done.revision, inputs: {
    version: 0, opinions: {}, descriptions: { [done.runs[1].task_id]: { 0: '保留转场' } },
  } })
  await request(linked + query, 'PUT', { ...plan, revision: done.revision,
    scenes: all.map((scene, i) => ({ ...scene, selected: i === 2 })) })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=linked&draft=' + linkedId)
  await create.click()
  await page.getByText('转场 · 镜头 1', { exact: true }).waitFor()
  await page.getByRole('button', { name: '返回处理' }).click()
  await page.getByRole('checkbox', { name: '转场', exact: true }).waitFor()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  const id = crypto.randomUUID()
  const path = base + '/storyboard-drafts/' + id
  const draft = await request(path + query, 'PUT', { revision: 0, name: '局部重做',
    stage: 'configure', source_version: createHash('sha256').update(excerpt).digest('hex'), scenes })
  const noted = await request(path + '/context' + query, 'PUT', { revision: draft.revision, scene_id: 'scene-0',
    shooting_notes: [{ id: 'shared', choice: 'adopt', text: '全程采用低机位' }] })
  await request(path + '/object-batch' + query, 'POST', { revision: noted.revision, request_id: crypto.randomUUID(),
    targets: { 'scene-0': null, 'scene-2': null } })
  const review = path + '/cross-scene-objects' + query
  const { items, revision } = await until(review, data => data.items.length === 2)
  const decisions = Object.fromEntries(items.map(({ task_id, candidate }, i) => [candidate.id, {
    task_id, story_id: items[0].candidate.id, asset_id: i ? 'costume-character' : 'object-browser-character',
    image_file_id: i ? 'costume-image' : 'object-browser-image',
  }]))
  await request(review, 'POST', { revision, decisions })
  const configured = await request(path + '/video-model' + query, 'PUT', {
    revision: (await request(path + query)).revision, model_id: 'story-video-model',
  })
  await request(path + '/generate' + query, 'POST', { revision: configured.revision })
  const initial = await until(path + query, data => data.runs.length === 2 && data.runs.every(run => run.review_status === 'passed'))
  const address = origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + id
  const button = name => page.getByRole('button', { name, exact: true })
  const list = base + '/canvases' + query
  page.on('request', req => { editorWindow ||= req.headers()['x-storyboard-window'] })
  await request(path + '/temporary-edits' + query, 'PUT', { revision: initial.revision, inputs: {
    version: 0, opinions: {}, descriptions: { [initial.runs[0].task_id]: { 0: '临时开场' } },
  } })
  const narrowed = await request(path + query, 'PUT', { revision: initial.revision,
    stage: 'configure', source_version: draft.source_version, scenes: scenes.map(scene => ({ ...scene, selected: scene.id === 'scene-2' })) })
  await assert.rejects(request(path + '/deliver' + query, 'POST', { defer: true, canvas_id: initial.canvas_id,
    revision: narrowed.revision, task_ids: [initial.runs[1].task_id] }), /请先核对尚未应用的镜头描述/)
  await page.goto(address)
  await create.click()
  await page.getByText('开场 · 镜头 1', { exact: true }).waitFor()
  await button('返回处理').click()
  const firstScene = page.getByRole('checkbox', { name: '开场', exact: true })
  assert.equal(await firstScene.isChecked(), false)
  await page.getByRole('button', { name: /^改选 · 开场/ }).click()
  await button('仅生成分镜设计').click()
  await page.getByText('直接影响 · 开场', { exact: true }).waitFor()
  await page.getByText('保留成果 · 离场', { exact: true }).waitFor()
  await page.getByRole('dialog').filter({ hasText: '核对改稿影响' }).getByRole('button', { name: /取.*消/ }).click()
  await page.getByRole('dialog').filter({ hasText: '改选目标视频模型' }).getByRole('button', { name: /取.*消/ }).click()
  await firstScene.click()
  await page.locator('input[aria-label="开场"]:checked').waitFor()
  await button('分镜生成').click()
  await create.waitFor()
  const choose = title => page.getByRole('navigation', { name: '场次进度' }).getByRole('button').filter({ hasText: title }).click()
  const field = title => page.getByLabel(title + '镜头 1 描述')
  const expand = async title => {
    if (!await field(title).isVisible()) await page.getByText(/^镜头 1 · /).click()
    await field(title).waitFor()
  }
  const discard = button('放弃这些修改并创建画布')
  await choose('开场')
  await expand('开场')
  assert.equal(await field('开场').inputValue(), '临时开场')
  const images = studio + '/entities/character/costume-character/images'
  const image = images + '/' + (await request(images)).items[0].id
  const replace = file_id => request(image, 'PATCH', { file_id })
  await replace('object-browser-image')
  await create.click()
  await discard.click()
  await button('更新「离场」的对象参考').waitFor()
  assert.equal(await create.count(), 0)
  assert.equal(await button('重试创建').count(), 0)
  assert.equal((await request(list)).pagination.total, 0)
  await replace('costume-image')
  await page.reload()
  await create.click()
  await control({ pause_worker: true })
  await discard.click()
  await until(path + query, state => state.delivering)
  await replace('object-browser-image')
  await control({ pause_worker: false })
  const rejected = await until(path + query, state => !state.delivering)
  assert.deepEqual(rejected.expired_reference_ids, ['scene-2'])
  assert.equal(rejected.delivery_failed, false, '引用失效应进入修正流程，不应显示直接重试')
  await button('更新「离场」的对象参考').waitFor()
  assert.equal(await button('重试创建').count(), 0)
  assert.equal((await request(list)).pagination.total, 0)
  const updateReference = button('更新「离场」的对象参考')
  await updateReference.click()
  await page.waitForURL(/step=configure/, { timeout: 4000 })
  await button('更新参考图').and(page.locator(':focus')).waitFor({ timeout: 4000 })
  await button('返回分镜配置').click()
  await updateReference.and(page.locator(':focus')).waitFor()
  await updateReference.click()
  await page.waitForURL(/step=configure/, { timeout: 4000 })
  await button('更新参考图').and(page.locator(':focus')).waitFor({ timeout: 4000 })
  await button('更新参考图').click()
  await button('确认采用').click()
  await page.getByText('保留成果 · 开场', { exact: true }).waitFor()
  await button('确认改稿').click()
  await control({ invalid_excerpt_text: '阿青离场。' })
  await button('生成剩余分镜（1 场）').click()
  await choose('离场')
  await button('重试本场').waitFor()
  assert.equal(await create.count(), 0)
  assert.equal((await request(list)).pagination.total, 0)
  const broken = await request(path + query)
  assert.equal(broken.runs[1].status, 'failed')
  assert.equal(broken.runs[0].task_id, initial.runs[0].task_id)
  await assert.rejects(request(path + '/deliver' + query, 'POST', {
    defer: true, canvas_id: initial.canvas_id, revision: broken.revision, task_ids: broken.runs.map(run => run.task_id),
    discard_edits_version: broken.temporary_edits.version,
  }), /离场.*请先核对分镜审查问题/)
  await control({ invalid_excerpt_text: '' })
  await button('重试本场').click()
  await create.waitFor()
  const repaired = await request(path + query)
  assert.equal(repaired.canvas_id, initial.canvas_id)
  assert.equal(repaired.runs[0].task_id, initial.runs[0].task_id)
  assert.notEqual(repaired.runs[1].task_id, initial.runs[1].task_id)
  assert.equal(repaired.runs[1].context.objects[0].image_file_id, 'object-browser-image')
  await choose('离场')
  await expand('离场')
  await field('离场').fill('临时离场')
  await create.click()
  for (const name of ['开场', '离场']) await page.getByText(name + ' · 镜头 1', { exact: true }).waitFor()
  await button('返回处理').click()
  await expand('开场')
  assert.equal(await field('开场').inputValue(), '临时开场')
  await create.click()
  await discard.click()
  await page.waitForURL('**/canvases/' + initial.canvas_id)
  const { document } = await request(studio + '/generation-canvases/' + initial.canvas_id + query)
  const { storyboard, cards, display_titles } = document
  assert.equal((await request(list)).pagination.total, 1)
  assert.doesNotMatch(JSON.stringify(document), /临时开场|临时离场/)
  assert.equal(cards.filter(card => card.type === 'content.basis' && card.text === excerpt).length, 1)
  assert.deepEqual(storyboard.scenes.map(scene => scene.title), ['开场', '转场', '离场'])
  assert.deepEqual(storyboard.scenes.map(scene => scene.task_id), [initial.runs[0].task_id, null, repaired.runs[1].task_id])
  assert.match(display_titles['card:' + storyboard.scenes[1].card_id], /未生成/)
  const notes = cards.filter(card => card.text === '全程采用低机位')
  assert.equal(notes.length, 1)
  assert.deepEqual(storyboard.origins[notes[0].id].applicability.shot_ids, storyboard.shots.map(shot => shot.shot_id))
  assert.equal(storyboard.objects.length, 1)
  const [shared] = storyboard.objects
  for (const shot of storyboard.shots) {
    assert.deepEqual(shot.segments.map(segment => segment.object_ids), [[shared.object_id]])
    assert.deepEqual(shot.reference_uses.map(use => use.object_id), [shared.object_id])
    const ref = cards.find(card => card.id === (shot.reference_overrides?.[shared.object_id] || shared.reference_card_id))
    assert.equal(ref.name_binding.card_id, shared.description_card_id)
  }
  console.log('Chapter delivery repair passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
