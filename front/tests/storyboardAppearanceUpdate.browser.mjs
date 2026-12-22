import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'
const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-appearance-update-', port: 5214, apiPort: 9214,
  env: { CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
try {
  const controls = api + '/test/runtime-controls'
  let editor
  page.on('request', req => { editor = req.headers()['x-storyboard-window'] || editor })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: editor ? { 'X-Storyboard-Window': editor } : {} })
    assert.ok(response.ok(), await response.text())
    const body = await response.json()
    return url === controls ? body : body.data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const path = chapters + '/planning/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const gaze = '甲组。老年的林渡站在镜前。'
  const reflection = '林渡回头。'
  const parts = [gaze + reflection, '乙组。少年与老年林渡同框。', '走出门。', '未选场次。']
  const raw = parts.join('')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  let end = 0
  await send(path + query, { revision: 0, stage: 'configure', name: '按确认依据生成',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i, selected: i !== 3, predecessor_id: i === 2 ? 's0' : null,
      span: { start: end, end: end += part.length } })) }, 'PUT')
  const front = ['object-browser-character', 'object-browser-image']
  const side = ['costume-character', 'costume-image']
  const add = async (scene_id, label, local, image, story, appearance) => {
    const prior = await read()
    const saved = await send(path + '/context' + query, { revision: prior.revision, scope: 'object',
      scene_id, object_action: 'add', object_id: 'member', object_kind: 'character', object_name: '林渡',
      object_description: local, expected_impact: prior.object_impact,
      object_span: scene_id === 's0' ? { start: 3, end: parts[0].length } : { start: 3, end: parts[1].length },
      ...(appearance ? { appearance_id: appearance } : { appearance_name: label, appearance_description: label + '造型' }),
      story_ids: story ? { member: story } : {}, choices: { member: image[0] },
      expected_images: { member: image[1] },
    }, 'PUT')
    return saved.contexts[scene_id].objects.at(-1)
  }
  const old = await add('s1', '老年', '拄杖', side)
  const young = await add('s1', '少年', '微笑', front, old.id)
  const current = await add('s0', '少年', '凝视', side, old.id, young.appearance_id)
  await send(path + '/generate' + query, { revision: (await read()).revision, request_id: crypto.randomUUID() })
  for (let i = 0; i < 150 && (await read()).runs.filter(r => r.review_status === 'passed').length !== 2; i++) await delay(150)
  const before = await read()
  assert.deepEqual(before.waiting_scene_ids, ['s2'])
  assert.equal(before.retained_scene_ids.length, 2)
  await send(controls, { group_members: [{
    kind: 'character', name: '林渡', story_id: old.id, appearance_id: old.appearance_id,
    excerpt: parts[0].slice(3), description: '回头',
  }] })
  const extract = async () => {
    const snapshot = await read()
    await send(path + '/object-batch' + query, { revision: snapshot.revision, request_id: crypto.randomUUID(),
      targets: { s0: snapshot.object_task_ids.s0 ?? null } })
    for (let i = 0; i < 100 && (await read()).object_task_statuses.s0 !== 'succeeded'; i++) await delay(150)
    const review = await send(path + '/cross-scene-objects' + query)
    assert.equal(review.items.find(row => row.candidate.id === current.id).extracted_appearance_id, old.appearance_id)
  }
  await extract()
  const calls = (await send(controls)).model_names
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  page.setDefaultTimeout(5000)
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  await button('拍摄准备').click()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '林渡')
  await button('核对更新').click()
  const preview = page.getByRole('region', { name: '组合预览' })
  const choose = name => page.getByText(name, { exact: true }).click()
  const profile = page.getByRole('textbox', { name: '形象描述' })
  assert.match(await preview.innerText(), /形象 · 待决定/)
  assert.match(await preview.innerText(), /本场名称 · 林渡/)
  await choose('使用新形象')
  assert.match(await preview.innerText(), /形象 · 老年/)
  assert.equal(await profile.inputValue(), '老年造型')
  await choose('保留当前形象')
  await choose('保留当前描述')
  assert.match(await preview.innerText(), /形象 · 少年.*本场描述 · 凝视/s)
  assert.equal(await profile.inputValue(), '少年造型')
  await choose('使用新描述')
  assert.match(await preview.innerText(), /形象 · 少年.*本场描述 · 回头/s)
  assert.deepEqual((await read()).contexts.s0.objects, [current])
  await page.reload()
  await button('返回').click()
  await page.getByRole('tab', { name: /有更新/ }).click()
  await button('查看林渡详情').click()
  await choose('使用新描述')
  assert.match(await preview.innerText(), /本场名称 · 林渡/)
  assert.ok(await button('确认更新').isDisabled())
  await choose('使用新形象')
  assert.equal(await profile.inputValue(), '老年造型')
  await choose('保留当前形象')
  await choose('保留当前描述')
  await button('确认更新').click()
  await button('查看林渡详情').waitFor()
  const kept = await read()
  assert.deepEqual(kept.contexts.s0.objects, [current])
  assert.deepEqual(kept.object_impact, before.object_impact)
  assert.deepEqual(kept.waiting_scene_ids, before.waiting_scene_ids)
  assert.deepEqual((await send(controls)).model_names, calls)
  await extract()
  await page.reload()
  await page.getByRole('tab', { name: /有更新/ }).click()
  await button('查看林渡详情').click()
  await choose('使用新描述')
  await choose('使用新形象')
  const reviewed = await read()
  await button('确认更新').click()
  const modal = page.getByRole('dialog', { name: '核对改稿影响' })
  await modal.waitFor()
  assert.match(await modal.innerText(), /成员 · 场景0 · 林渡.*直接影响 · 场景0.*依赖后场 · 场景2.*撤销等待授权 · 场景2.*保留成果 · 场景1/s)
  await page.screenshot({ path: output + '/impact.png' })
  const other = await device()
  let owner
  other.on('request', req => { owner = req.headers()['x-storyboard-window'] || owner })
  await other.goto(page.url())
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor({ timeout: 15000 })
  await modal.waitFor({ state: 'hidden' })
  const first = editor
  assert.ok(owner && owner !== first)
  const stale = async windowId => {
    const result = await page.request.post(path + '/cross-scene-objects' + query, {
      headers: { 'X-Storyboard-Window': windowId },
      data: { revision: reviewed.revision, expected_impact: reviewed.object_impact, decisions: {
        [current.id]: { task_id: reviewed.object_task_ids.s0, story_id: old.id, review_update: true,
          asset_id: current.asset_id, image_file_id: current.image_file_id,
          name: '林渡', description: '回头', appearance_id: old.appearance_id },
      } },
    })
    assert.equal(result.status(), 409, await result.text())
    return result.text()
  }
  await stale(first)
  editor = owner
  const stopped = await send(path + '/stop' + query, { revision: reviewed.revision, task_id: null })
  assert.deepEqual(stopped.waiting_scene_ids, [])
  assert.equal(stopped.revision, reviewed.revision)
  assert.match(await stale(owner), /重新核对修改影响/)
  await extract()
  assert.notEqual((await read()).object_task_ids.s0, reviewed.object_task_ids.s0)
  const priorCalls = (await send(controls)).model_names
  await stale(owner)
  assert.deepEqual((await read()).contexts, reviewed.contexts)
  assert.deepEqual((await read()).object_impact, stopped.object_impact)
  await button('接管编辑').click()
  await button('接管编辑').waitFor({ state: 'hidden' })
  await other.reload()
  await other.getByRole('button', { name: '接管编辑' }).waitFor()
  await page.reload()
  await page.getByRole('tab', { name: /有更新/ }).click()
  await button('查看林渡详情').click()
  assert.match(await preview.innerText(), /形象 · 待决定/)
  await choose('使用新描述')
  await choose('使用新形象')
  await button('确认更新').click()
  assert.doesNotMatch(await modal.innerText(), /撤销等待授权/)
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await modal.waitFor({ state: 'hidden' })
  const cancelled = await read()
  assert.deepEqual(cancelled.contexts, kept.contexts)
  assert.deepEqual(cancelled.object_impact, stopped.object_impact)
  await send(path + '/generate' + query, { revision: cancelled.revision, scene_ids: ['s2'], request_id: crypto.randomUUID() })
  assert.deepEqual((await read()).waiting_scene_ids, ['s2'])
  await page.reload()
  await page.getByRole('tab', { name: /有更新/ }).click()
  await button('查看林渡详情').click()
  await choose('使用新描述')
  await choose('使用新形象')
  await button('确认更新').click()
  assert.match(await modal.innerText(), /撤销等待授权 · 场景2/)
  await modal.getByRole('button', { name: '确认改稿' }).click()
  await page.getByRole('region', { name: '对象参考' }).getByText('回头', { exact: true }).first().waitFor()
  await page.reload()
  const after = await read()
  assert.deepEqual(after.contexts.s0.objects, [{ ...current, appearance_id: old.appearance_id, description: '回头' }])
  assert.equal(before.scenes[3].selected, false)
  assert.deepEqual(after.scenes[3], before.scenes[3])
  assert.deepEqual(after.contexts.s3, before.contexts.s3)
  assert.deepEqual(after.contexts.s1, before.contexts.s1)
  assert.deepEqual(after.waiting_scene_ids, [])
  assert.deepEqual(after.runs.map(r => r.task_id), before.runs.filter(r => r.scene_id === 's1').map(r => r.task_id))
  assert.deepEqual((await send(controls)).model_names, priorCalls)
  assert.deepEqual(after.appearances, before.appearances)
  await other.reload()
  await other.getByRole('button', { name: '接管编辑' }).waitFor()
  const remote = await other.request.get(path + query)
  assert.deepEqual((await remote.json()).data.contexts, after.contexts)
  await other.close()
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
