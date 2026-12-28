import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's09b03-', port: 39703, apiPort: 39803,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  page.setDefaultNavigationTimeout(90000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [
    { id: 'yard', location: '空院', items: [{ id: 'mist', kind: 'action', text: '清晨，薄雾漫过空院。' }] },
    { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] },
    ...Array.from({ length: 18 }, (_, i) => ({
      id: 's' + (i + 3), location: '仓库' + (i + 3),
      items: [{ id: 'a' + (i + 3), kind: 'action', text: '敲门 ' + (i + 3) }],
    })),
  ]
  scenes[2].participants = [{ id: 'guest', name: '来客', object_id: 'person', position: '门外' }]
  scenes[2].items[0].participant_ids = ['guest']
  const objects = [{ id: 'person', name: '阿青', origin: 'manual' }]
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  const query = '?project_id=canvas-project'
  const trial = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const trialUrl = studio + '/generation-canvases/' + trial.id + query
  const initial = await send(trialUrl)
  const shot = { id: 'door', name: '试拍', type: 'direction.shot', visible_result: { text: '画布手改' } }
  await send(trialUrl, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, ...initial.document.cards] } }, 'PUT')
  const { send: read } = storyboardRequests(await device(), controls)
  const original = await read(trialUrl)
  assert.ok(original.document.cards.some(card => card.id === 'door'))
  const canvases = await read(studio + '/generation-canvases')
  console.log('独立试拍', trial.id, original.revision)
  const image = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: 'canvas-project', file: { name: 'study.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const file = studio + '/files/' + file_id
  const target = path + '/shooting-plans/' + crypto.randomUUID()
  const base = { edit_token: crypto.randomUUID(), name: '分批准备', basis_version: chapter.basis_version }
  let batch = await send(target, { ...base, revision: 0, direction: { carry: [
    { source: 'end', target: 'a3', participant: 'guest', subject: '下车姿态', need: 'board', explanation: '' },
  ] } }, 'PUT')
  for (const n of [1, 3, 5, 8]) {
    const shot_id = crypto.randomUUID()
    batch = await send(target, { ...base, revision: batch.revision, add_shot: {
      id: shot_id, item_ids: [scenes[n - 1].items[0].id], intent: '留存' + n, technique: '平视',
      picture: '场景', duration: 4, ...(n === 5 ? { limit_seconds: 2 } : {}),
    } }, 'PUT')
    if (n === 8) for (const intent of ['远景', '近景']) batch = await send(target, { ...base, revision: batch.revision, plan_still: {
      shot_id, approach_id: shot_id, position: { position_id: crypto.randomUUID(), purpose: 'image', intent },
      ...(intent === '近景' ? { file_id } : {}),
    } }, 'PUT')
  }
  await send(target + '/editor', { edit_token: base.edit_token, action: 'release' })
  const emptyPath = path + '/shooting-plans/' + crypto.randomUUID()
  const empty = await send(emptyPath, { ...base, name: '尚未分镜', revision: 0 }, 'PUT')
  await send(emptyPath + '/editor', { edit_token: base.edit_token, action: 'release' })
  const before = await read(controls)
  assert.ok(before.analysis_calls.length > 0)
  const usages = await read(file)
  assert.equal(usages.plan_locations.length, 1)
  const tasks = await read(api + '/api/v1/film/tasks')
  await page.goto(url + '&canvases=' + id)
  await click(base.name)
  for (const n of [1, 3, 5, 8]) await page.getByLabel('本次工作第 ' + n + ' 场', { exact: true }).check()
  for (const n of [1, 3]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
  await page.getByLabel('仅查阅第 2 场', { exact: true }).check()
  const delivery = page.getByRole('region', { name: '交付准备预览' })
  assert.match(await delivery.innerText(), /可纳入.*留存1.*仅设计.*等待前场分镜.*下车姿态.*留存3/s)
  assert.doesNotMatch(await delivery.innerText(), /留存5|留存8/)
  assert.equal(await page.getByLabel('本次工作第 2 场', { exact: true }).isChecked(), false)
  for (const n of [5, 8]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
  assert.match(await delivery.innerText(), /超出时限.*等待前场分镜.*暂不纳入.*留存5.*可纳入.*留存8.*已规划.*缺正文/s)
  await delivery.getByLabel('纳入第 1 镜').uncheck({ timeout: 3000 })
  assert.match(await delivery.innerText(), /拟新增 1 镜/)
  const eighth = delivery.getByRole('article').filter({ hasText: '留存8' })
  await eighth.getByLabel('纳入图片位置 1').uncheck({ timeout: 3000 })
  assert.match(await delivery.innerText(), /拟新增 1 镜.*制作位置 1/)
  assert.ok(await eighth.getByLabel('纳入图片位置 2').isChecked())
  await eighth.getByLabel('纳入图片位置 2').uncheck()
  assert.match(await delivery.innerText(), /拟新增 1 镜.*制作位置 0/)
  await eighth.getByLabel('纳入主拍法').check()
  assert.match(await delivery.innerText(), /拟新增 1 镜.*制作位置 2/)
  assert.match(await eighth.innerText(), /缺正文.*待素材/)
  await page.getByLabel('拟交付第 8 场', { exact: true }).uncheck()
  await page.getByLabel('拟交付第 1 场', { exact: true }).uncheck()
  assert.match(await delivery.innerText(), /没有可独立交付的镜头/)
  assert.ok(await delivery.getByLabel('纳入第 3 镜').isDisabled())
  await click('取消拟交付')
  assert.equal(await delivery.count(), 0)
  await click('返回画布列表')
  await click(empty.name)
  await page.getByLabel('拟交付第 4 场', { exact: true }).check()
  assert.match(await delivery.innerText({ timeout: 3000 }), /没有可独立交付的镜头/)
  await delivery.getByRole('button', { name: '定位剧本条目' }).first().click()
  const excerpt = page.getByRole('region', { name: '剧本位置', exact: true })
  assert.equal(await excerpt.locator('mark').innerText(), '敲门 4')
  await click('返回定位处')
  await click('取消拟交付')
  assert.deepEqual(await read(emptyPath), empty)
  assert.deepEqual(await read(target), batch)
  assert.deepEqual(await read(trialUrl), original)
  assert.deepEqual(await read(studio + '/generation-canvases'), canvases)
  assert.deepEqual(await read(file), usages)
  assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks)
  const after = await read(controls)
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], before[key])
  console.log('分批准备', batch.id, batch.revision, file_id, before.analysis_calls.length, before.media_calls.length)
} finally { await cleanup() }
