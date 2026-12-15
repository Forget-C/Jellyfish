import { selectObjectGroup, chooseMemberReference } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reference-repair-', port: 4876, apiPort: 8876,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const chapters = studio + '/chapters'
  const path = chapters + '/reference-repair/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。小张。小李。', '乙组。小张。', ...Array(3).fill('甲组。小张。')]
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'reference-repair', project_id: 'canvas-project', index: 0, title: '主图变化', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 6; i++) await delay(150)
  const before = await send(review)
  const rows = before.items.filter(row => row.candidate.name === '小张')
  const story = rows[0].candidate.id

  const character = studio + '/entities/character/object-browser-character'
  const images = character + '/images'
  const image = images + '/' + (await send(images)).items[0].id
  const link = { asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }
  const identity = index => index < 3 ? story : rows[3].candidate.id
  const staged = await send(path + '/candidate-edits' + query, { revision: before.revision,
    changes: Object.fromEntries(rows.map((row, i) => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { story_id: identity(i), selected: false,
        ...(i < 4 ? { reference_changed: true, ...link } : {}) } } }])) }, 'PUT')
  await send(review, { revision: staged.revision, decisions: Object.fromEntries(rows.flatMap((row, i) =>
    i === 0 || i === 1 || i === 3 ? [[row.candidate.id, { task_id: row.task_id, story_id: identity(i), ...link }]] : [])) })
  const read = () => send(path + query)
  const current = async () => (await send(review)).items.filter(row => row.candidate.name === '小张')
  await send(image, { file_id: 'costume-image' }, 'PATCH')
  const expired = await read()
  assert.deepEqual(expired.expired_reference_ids, ['s0', 's1', 's3'])
  assert.equal(expired.scene_blockers.s0.references, '请更新失效的对象参考')
  assert.notEqual(expired.scene_blockers.s2?.references, '请更新失效的对象参考')
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
    await button('全场对象管理').click()
    await selectObjectGroup(page, '小张', 1)
  }
  const card = i => page.getByRole('article', { name: '场景' + i + ' · 小张' })
  const client = await page.context().newCDPSession(page)
  await client.send('Network.enable')
  await client.send('Network.setCacheDisabled', { cacheDisabled: true })
  const block = (...urls) => client.send('Network.setBlockedURLs', { urls })
  await open()
  await card(0).getByRole('button', { name: '核对主图' }).click({ timeout: 4000 })
  const dialog = page.getByRole('dialog', { name: '核对主图' })
  for (const [label, file] of [['原参考图', 'object-browser-image'], ['当前主图', 'costume-image']]) {
    assert.ok((await dialog.getByRole('img', { name: label }).getAttribute('src')).includes(file))
  }
  assert.ok(await dialog.getByRole('radio', { name: '当前对象' }).isChecked())
  await dialog.getByRole('radio', { name: '全组' }).check()
  await block('*/candidate-edits*')
  await button('更新 3 个对象的参考图').click()
  await dialog.getByRole('alert').waitFor()
  await block()
  assert.equal((await current())[2].image_file_id, 'object-browser-image')
  await button('更新 3 个对象的参考图').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual((await current()).map(row => row.image_file_id),
    ['object-browser-image', 'object-browser-image', 'costume-image', 'object-browser-image', null])
  await button('保存修改').click()
  await button('已确认 3/6').waitFor()
  await open()
  await card(0).getByRole('img', { name: '已有角色' }).waitFor()
  assert.deepEqual((await current()).map(row => row.image_file_id),
    ['costume-image', 'costume-image', 'costume-image', 'object-browser-image', null])
  const repaired = await read()
  assert.deepEqual(repaired.expired_reference_ids, ['s3'])
  assert.equal(repaired.scene_blockers.s0?.references, undefined)
  assert.equal((await current())[2].selected, false)

  const saved = await current()
  await selectObjectGroup(page, '小张', 4)
  await block('*/files/costume-image/*')
  await selectObjectGroup(page, '小张', 1)
  const retry = card(0).getByRole('button', { name: '重试图片' })
  await retry.waitFor({ timeout: 4500 })
  assert.equal(await card(0).getByText('纯文字').count(), 0)
  await block()
  await retry.click()
  await card(0).getByRole('img', { name: '已有角色' }).waitFor()
  await retry.waitFor({ state: 'hidden' })
  assert.deepEqual(await current(), saved)
  // 未保存的本场改选遇到再次换图时，应比对用户刚选的图片。
  const alternate = studio + '/entities/character/costume-character/images'
  const alternateImage = alternate + '/' + (await send(alternate)).items[0].id
  await send(alternateImage, { file_id: 'object-browser-image' }, 'PATCH')
  await chooseMemberReference(page, '场景0 · 小张', '换装参考')
  await send(alternateImage, { file_id: 'costume-image' }, 'PATCH')
  await button('保存修改').click()
  await card(0).getByRole('button', { name: '核对主图' }).click()
  assert.ok((await dialog.getByRole('img', { name: '原参考图' }).getAttribute('src')).includes('object-browser-image'))
  await button('更新 1 个对象的参考图').click()
  await dialog.waitFor({ state: 'hidden' })
  await button('保存修改').click()
  await button('已确认 3/6').waitFor()
  assert.equal((await current())[0].asset_id, 'costume-character')
  await send(image, undefined, 'DELETE')
  await open()
  await card(1).getByText('主图已移除').waitFor()
  await card(1).getByRole('button', { name: '准备图片' }).waitFor()
  await send(character, undefined, 'DELETE')
  await open()
  await card(1).getByText('项目资源已删除').waitFor()
  await card(1).getByRole('button', { name: '重新选用' }).waitFor()
  await card(2).getByRole('button', { name: '仅用文字' }).click()
  await card(2).getByText('纯文字').waitFor()
  assert.equal((await current())[2].asset_id, null)
  assert.deepEqual((await read()).expired_reference_ids, ['s1', 's3'])
} finally { await cleanup() }
