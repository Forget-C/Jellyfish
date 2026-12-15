import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-member-reference-', port: 5099, apiPort: 9099,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  let editorWindow
  page.on('request', req => { editorWindow ||= req.headers()['x-storyboard-window'] })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data,
      headers: editorWindow ? { 'X-Storyboard-Window': editorWindow } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const chapters = studio + '/chapters'
  const path = chapters + '/member-reference/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。小张。', '乙组。小张。']
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'member-reference', project_id: 'canvas-project', index: 0, title: '主图变化', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 2; i++) await delay(150)
  const before = await send(review)
  const rows = before.items.filter(row => row.candidate.name === '小张')
  const story = rows[0].candidate.id

  await send(path + '/candidate-edits' + query, { revision: before.revision,
    changes: Object.fromEntries(rows.map(row => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { story_id: story } } }])) }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').tap()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').tap()
  await page.getByRole('article', { name: /^小张/ }).getByRole('button', { name: '确认', exact: true }).tap()
  await page.getByRole('article', { name: '小张 · 已确认' }).waitFor()
  await button('全场对象管理').tap()
  await selectObjectGroup(page, '小张')
  const card = i => page.getByRole('article', { name: '场景' + i + ' · 小张' })
  const frame = (i, name) => card(i).getByRole('button', { name, exact: true })
  const state = async () => (await send(review)).items.filter(row => row.candidate.name === '小张')
    .map(row => [row.adopted, row.story_id, row.image_file_id])
  const expectRefs = async (a, b, confirmed = false) => {
    const expected = [[true, story, a], [confirmed, story, b]]
    for (let i = 0; i < 40; i++) {
      if (isDeepStrictEqual(await state(), expected)) return
      await delay(100)
    }
    assert.deepEqual(await state(), expected)
  }
  const select = async resource => {
    const picker = page.getByRole('dialog', { name: '选用项目资源' })
    const quick = page.getByRole('dialog', { name: '本组参考' })
    await quick.or(picker).waitFor()
    if (await quick.isVisible()) await quick.getByRole('button', { name: '选用其他资源' }).tap()
    await picker.getByRole('button', { name: '选择' + resource, exact: true }).tap()
    await picker.getByRole('button', { name: '确认选用' }).tap()
    await picker.waitFor({ state: 'hidden' })
  }
  const placeholder = frame(0, '绑定参考图')
  await placeholder.waitFor({ timeout: 4000 })
  const size = await placeholder.boundingBox()
  await placeholder.tap()
  await select('已有角色')
  await expectRefs('object-browser-image', null)
  const photo = card(0).getByRole('img', { name: '已有角色' })
  const box = await photo.boundingBox()
  assert.equal(box.width, size.width)
  assert.equal(box.height, size.height)
  await photo.tap()
  await page.getByText('小张 · 已有角色', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  await frame(1, '绑定参考图').tap()
  await select('换装参考')
  await expectRefs('object-browser-image', 'costume-image')
  await card(1).getByText('小张', { exact: true }).tap()
  await button('确认对象').tap()
  await expectRefs('object-browser-image', 'costume-image', true)
  await selectObjectGroup(page, '小张')
  await frame(0, '更多操作：小张').tap()
  await page.getByRole('menuitem', { name: '清除关联' }).tap()
  await expectRefs(null, 'costume-image', true)
  await placeholder.tap()
  await select('已有角色')
  await expectRefs('object-browser-image', 'costume-image', true)
  const read = () => send(path + query)
  const configured = await send(path + '/video-model' + query, {
    revision: (await read()).revision, model_id: 'story-video-model',
  }, 'PUT')
  const images = studio + '/entities/character/object-browser-character/images'
  const image = images + '/' + (await send(images)).items[0].id
  await send(image, { file_id: 'costume-image' }, 'PATCH')
  await assert.rejects(send(path + '/generate' + query, { revision: configured.revision, scene_id: 's0' }), /失效|参考/)
  await page.reload()
  await selectObjectGroup(page, '小张')
  const repair = frame(0, '参考失效，重新绑定')
  await repair.waitFor()
  await expectRefs('object-browser-image', 'costume-image', true)
  await card(0).getByText('小张', { exact: true }).tap()
  const detail = page.getByRole('region', { name: '项目参考' })
  await detail.getByText('参考图已变化', { exact: true }).waitFor()
  assert.equal(await detail.getByRole('img', { name: '小张已选参考图' }).count(), 0)
  await detail.getByRole('button', { name: '参考失效，重新绑定' }).tap()
  await select('已有角色')
  await expectRefs('costume-image', 'costume-image', true)
  await page.reload()
  await selectObjectGroup(page, '小张')
  await photo.waitFor()
  assert.ok((await photo.getAttribute('src')).includes('costume-image'))
  await button('返回').tap()
  await send(image, { file_id: 'object-browser-image' }, 'PATCH')
  await page.reload()
  await button('查看小张详情').tap()
  await detail.getByRole('button', { name: '参考失效，重新绑定' }).tap()
  await select('已有角色')
  await expectRefs('object-browser-image', 'costume-image', true)
  const revision = (await read()).revision
  await send(path + '/generate' + query, { revision })
  let generated = await read()
  for (let i = 0; i < 80 && generated.runs.filter(run => run.review_status === 'passed').length < 2; i++) {
    await delay(150)
    generated = await read()
  }
  assert.deepEqual(generated.runs.map(run => run.review_status), ['passed', 'passed'])
  await send(image, { file_id: 'costume-image' }, 'PATCH')
  await assert.rejects(send(path + '/deliver' + query, {
    defer: true, canvas_id: generated.canvas_id, revision: generated.revision,
    task_ids: generated.runs.map(run => run.task_id),
  }), /参考.*失效|失效.*参考/)
  assert.deepEqual((await read()).expired_reference_ids, ['s0'])
} finally { await cleanup() }
