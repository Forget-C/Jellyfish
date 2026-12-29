// 复用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'
import { openCanvasCard, openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const initialGrants = JSON.parse(await readFile(grants, 'utf8'))
async function setGrants(value) {
  await writeFile(grants + '.new', JSON.stringify(value))
  await rename(grants + '.new', grants)
}
const studio = '/api/v1/studio'
const files = studio + '/files'
const id = randomUUID().slice(0, 8)
const chapter = id + '-chapter'
const client = await request.newContext({ baseURL: backend })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(15000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
let provider
try {
  provider = await createImageProvider(client)
  const { calls, images } = provider
  await post(studio + '/projects', { id, name: id, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
  const query = '?project_id=' + id
  const options = { client, web, page, id, chapter, modelId: provider.id }
  const source = studio + '/chapters/' + chapter
  const release = provider.holdRequests()
  const generating = generateImages(options)
  try {
    await Promise.race([generating, (async () => {
      for (let i = 0; !calls.length && i < 100; i++) await page.waitForTimeout(150)
    })()])
    assert.equal(calls.length, 1)
    assert.equal((await client.delete(source)).status(), 409)
    assert.equal((await get(source)).id, chapter)
    console.log('busy chapter protected', id)
  } finally {
    release()
  }
  const { canvas, path, url, submission } = await generating
  const media = async () => (await get(files + query)).items
  const items = await media()
  assert.equal(items.length, 2)
  const detail = file => get(files + '/' + file)
  const original = await detail(items[0].id)
  const result = await get('/api/v1/film/tasks/' + original.generation_task_id + '/result')
  assert.equal(result.status, 'succeeded')
  const download = async () => {
    for (const file of items) {
      const output = result.outputs.find(row => row.file_id === file.id)
      assert.deepEqual(await (await client.get(files + '/' + file.id + '/download')).body(), images[output.ordinal])
    }
  }
  await download()
  // 使用同一张图片的字节建立独立的项目造型，删除来源章节后核实成员和文件均仍有效。
  const roleId = randomUUID()
  const roles = studio + '/entities/character'
  await post(roles, { id: roleId, project_id: id, name: '林渡' })
  const looks = roles + '/' + roleId + '/looks'
  const suit = await data(await client.post(looks, { multipart: {
    request_id: randomUUID(), name: '工装', view_angle: 'FRONT',
    file: { name: 'costume.png', mimeType: 'image/png', buffer: images[0] },
  } }))
  const lookFile = suit.images[0].file_id
  assert.ok(!items.some(item => item.id === lookFile))
  const checkLook = async () => {
    assert.deepEqual((await get(looks))[0].images, suit.images)
    assert.equal((await detail(lookFile)).asset_locations[0].look_id, suit.id)
    assert.deepEqual(await (await client.get(files + '/' + lookFile + '/download')).body(), images[0])
    assert.equal(calls.length, 1)
  }
  await checkLook()
  console.log('source', id, canvas.id, result.task_id, original.id)
  const other = id + '-other'
  await post(studio + '/chapters', { id: other, project_id: id, index: 2, title: other, raw_text: '下场。' })
  const selectOriginal = async () => {
    const next = await post(studio + '/chapters/' + other + '/canvases' + query + '&request_id=' + randomUUID())
    await page.goto(url.replace(chapter, other).replace(canvas.id, next.id))
    await openCardList(page)
    await page.getByRole('button', { name: '图片卡', exact: true }).click()
    const card = await page.locator('[data-card-id][data-card-type="content.image"]').getAttribute('data-card-id')
    const edit = await openCanvasCard(page, card)
    await edit.getByRole('button', { name: '从素材中选择', exact: true }).click()
    const library = page.getByRole('dialog', { name: '项目文件库' })
    await library.getByRole('button', { name: '选用 ' + original.name, exact: true }).click()
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(next.id))
    await page.getByRole('button', { name: '保存画布', exact: true }).click()
    assert.equal((await saved).status(), 200)
    const reopened = await get(studio + '/generation-canvases/' + next.id + query)
    assert.equal(reopened.document.cards.find(row => row.id === card).file_id, original.id)
    return { canvasId: next.id, cardId: card }
  }
  const { canvasId: saved, cardId: savedCardId } = await selectOriginal()
  const locations = async () => (await detail(original.id)).canvas_locations.map(row => row.canvas_id).sort()
  assert.deepEqual(await locations(), [canvas.id, saved].sort())
  const tenant = initialGrants.default
  await setGrants({ ...initialGrants, default: { ...tenant, reader: { ...tenant?.reader, [id]: 'read' } } })
  const denied = await page.request.delete(backend + source, { headers: { 'X-Synth-User': 'reader' } })
  assert.equal(denied.status(), 403)
  assert.equal((await get(source)).id, chapter)
  assert.deepEqual(await locations(), [canvas.id, saved].sort())
  await download()
  console.log('reader denied, uses retained', saved)
  assert.equal((await client.delete(source)).status(), 409)
  // 同一原件同时用于来源、他章和本章另一张独立画布中的两张内容卡。
  const trial = await post(source + '/canvases' + query + '&request_id=' + randomUUID())
  const trialPath = studio + '/generation-canvases/' + trial.id + query
  const editTrial = async (before, cards) => {
    await data(await client.put(trialPath, { data: {
      request_id: randomUUID(), expected_revision: before.revision, document: { ...before.document, cards },
    } }))
    return get(trialPath)
  }
  const withCards = await editTrial(trial, [...trial.document.cards,
    { id: 'first', type: 'content.image', file_id: original.id },
    { id: 'second', type: 'content.image', file_id: original.id },
  ])
  const savedPath = studio + '/generation-canvases/' + saved + query
  const savedCanvas = await get(savedPath)
  const savedCard = savedCanvas.document.cards.find(card => card.id === savedCardId)
  const reader = { headers: { 'X-Synth-User': 'reader' } }
  const retained = async (sourcePresent, trialCards) => {
    const expected = [
      [other, saved, savedCard.id, 'card_content'],
      ...trialCards.map(card => [chapter, trial.id, card, 'card_content']),
    ]
    if (sourcePresent) expected.push([chapter, canvas.id, 'm', 'current_output'])
    const read = await data(await page.request.get(backend + files + '/' + original.id, reader))
    for (const view of [read, await detail(original.id)]) {
      assert.equal(view.deleted, false)
      assert.equal(view.deletion_status, null)
      assert.deepEqual(view.projects, { [id]: id })
      assert.equal(view.visible_usage_count, expected.length)
      assert.deepEqual(view.canvas_locations.map(row =>
        [row.chapter_id, row.canvas_id, row.card_id, row.kind]).sort(), expected.sort())
    }
    const otherCanvas = await data(await page.request.get(backend + savedPath, reader))
    assert.equal(otherCanvas.revision, savedCanvas.revision)
    assert.deepEqual(otherCanvas.document.cards.find(card => card.id === savedCard.id), savedCard)
    const image = await page.request.get(backend + files + '/' + original.id + '/download', reader)
    assert.deepEqual(await image.body(), images[result.outputs.find(row => row.file_id === original.id).ordinal])
    assert.equal(calls.length, 1)
  }
  await retained(true, ['first', 'second'])
  const remaining = await editTrial(withCards, withCards.document.cards.filter(card => card.id !== 'first'))
  assert.deepEqual(remaining.document.cards.filter(card => card.file_id === original.id).map(card => card.id), ['second'])
  await retained(true, ['second'])
  await data(await client.delete(trialPath + '&expected_revision=' + remaining.revision))
  assert.equal((await client.get(trialPath)).status(), 404)
  await retained(true, [])
  console.log('card and canvas removed', trial.id, savedCard.id)
  const preview = await get(source + '/deletion-preview')
  assert.deepEqual(preview.canvases.map(row => row.id), [canvas.id])
  assert.ok(preview.shared_files.includes(original.id))
  await post(source + '/deletion', { token: preview.token, settings: [] })
  assert.equal((await client.get(source)).status(), 404)
  assert.equal((await client.get(path + query)).status(), 404)
  await download()
  await checkLook()
  assert.deepEqual((await media()).map(row => row.id).sort(), [...items.map(row => row.id), lookFile].sort())
  await retained(false, [])
  for (const item of items) {
    const kept = await detail(item.id)
    assert.equal(kept.deletion_status, null)
    assert.equal(kept.generation_task_id, null)
    assert.deepEqual(kept.task_locations, [])
    assert.equal(kept.visible_usage_count, item.id === original.id ? 1 : 0)
    console.log('retained', item.id, kept.usage_status, kept.usage_count)
  }
  await page.goto(web + '/projects/' + id + '?tab=files')
  const search = page.getByLabel('搜索文件名或标签')
  await search.fill('absent-' + id)
  await search.press('Enter')
  await page.getByText('无匹配文件').waitFor()
  await search.fill(original.name)
  await search.press('Enter')
  await page.getByRole('button', { name: '预览' + original.name, exact: true }).click()
  const { canvasId: selected } = await selectOriginal()
  await page.reload()
  await page.locator('[data-card-id][data-card-type="content.image"]').waitFor()
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '新章。' })
  assert.deepEqual((await get(source + '/canvases' + query)).items, [])
  const stale = page.waitForResponse(r => new URL(r.url()).pathname === path)
  await page.goto(url)
  assert.equal((await stale).status(), 404)
  const checkRetired = async () => {
    const repeated = await page.request.post(backend + path + '/runs' + query, { data: submission })
    assert.equal(repeated.status(), 404)
    assert.equal((await client.get('/api/v1/film/tasks/' + result.task_id + '/result')).status(), 404)
    assert.equal((await client.get(path + query)).status(), 404)
    await download()
  }
  await checkRetired()
  assert.deepEqual(await locations(), [saved, selected].sort())
  assert.equal(calls.length, 1)
  console.log('reused, same-name replacement isolated', selected)

  await checkLook()
  assert.equal((await client.delete(studio + '/projects/' + id)).status(), 409)
  await checkLook()
  await post(looks + '/' + suit.id + '/remove', suit)
  assert.deepEqual(await get(looks), [])
  assert.deepEqual(await (await client.get(files + '/' + lookFile + '/download')).body(), images[0])
  await data(await client.delete(studio + '/projects/' + id))
  await post(studio + '/projects', { id, name: id, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '另一个项目。' })
  await checkRetired()
  assert.deepEqual(await media(), [])
  assert.deepEqual((await get(source + '/canvases' + query)).items, [])
  for (const item of items) {
    const orphan = await detail(item.id)
    assert.deepEqual(orphan.projects, {})
    assert.deepEqual(orphan.canvas_locations, [])
    const denied = await page.request.get(backend + files + '/' + item.id + '/download',
      { headers: { 'X-Synth-User': 'reader' } })
    assert.equal(denied.status(), 404)
  }
  assert.equal(calls.length, 1)
  console.log('same project id, old run and grants isolated', id)
} finally {
  await setGrants(initialGrants)
  provider?.close()
  await browser.close()
  await client.dispose()
}
