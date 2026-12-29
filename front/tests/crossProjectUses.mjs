import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { verifyFileCleanup } from './outputDeletion.mjs'

// J-01 复用混合首交，正式选片与备选选片分别锁定同一上传件。
export async function crossProjectUses({ page, origin, studio, send, read, verifyTraffic, controls, canvasPath, canvas, mixed, target }) {
  const a = 'canvas-project'
  const b = randomUUID()
  await send(studio + '/projects', { id: b, name: '乙', style: '真人都市' })
  const file = { name: 'cross.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = await page.request.post(studio + '/files/upload', { multipart: { project_id: a, file } })
  assert.ok(upload.ok(), await upload.text())
  const { id: file_id, name } = (await upload.json()).data
  const path = studio + '/files/' + file_id
  const membership = project => path + '/projects/' + project + '?request_id=' + randomUUID()
  await send(membership(b), undefined, 'PUT')
  const content = { id: 'shared', type: 'content.image', file_id }
  const source = { card_id: content.id, file_id }
  const select = position => Object.assign(position, { external_sources: [source], selection: { ...source, modality: 'image' } })
  const save = (url, current, cards) => send(url, { expected_revision: current.revision, request_id: randomUUID(),
    document: { ...current.document, cards: [...current.document.cards, ...cards] } }, 'PUT')
  select(mixed.production_positions.find(p => p.purpose === 'image'))
  await save(canvasPath, canvas, [content])
  const create = async (project_id, index, cards) => {
    const id = randomUUID()
    const query = project_id ? '?project_id=' + project_id : ''
    if (project_id) await send(studio + '/chapters', { id, index, project_id, title: id, raw_text: '开场。' })
    const current = project_id
      ? await send(studio + '/chapters/' + id + '/canvases' + query + '&request_id=' + randomUUID(), {})
      : await send(studio + '/generation-canvases', { name: id })
    const url = studio + '/generation-canvases/' + current.id + query
    await save(url, current, cards)
    return { id: current.id, url }
  }
  const next = await create(a, 33, [content, { id: 'extra', name: '补镜', type: 'direction.shot',
    alternatives: [{ alternative_id: 'also', replaces: 'whole',
      production_positions: [select({ position_id: 'other', purpose: 'image' })] }] }])
  const draft = await read(next.url)
  draft.document.edges.push({ id: 'link', source_card: content.id, source_port: 'image', target_card: 'ref', target_port: 'image_source' })
  draft.document.input_order = { ref: { image_source: ['link'] } }
  await save(next.url, draft, [{ id: 'ref', type: 'reference.character', name: '林渡',
    image_binding: { file_id, source: { canvas_id: next.id, card_id: content.id, port_id: 'image', position: 0 } } }])
  const second = await create(b, 1, [content])
  const free = await create(null, null, [content])
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: randomUUID(), project_id: a, name: '江涛' })
  const photos = actors + '/' + actor.id + '/images'
  const photo = await send(photos, { file_id, view_angle: 'LEFT' })
  const { id, view_angle, is_primary, is_view_default } = photo
  const library = await send(actors + '/' + actor.id + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [{ id, file_id, view_angle, is_primary, is_view_default }],
  })
  const copy = (await send(actors + '/' + library.id + '/images')).items[0].file_id
  assert.notEqual(copy, file_id)
  const roles = studio + '/entities/character'
  const role = await send(roles, { id: randomUUID(), project_id: a, name: '林渡' })
  const looks = roles + '/' + role.id + '/looks'
  const look = await send(looks + '/confirm-uploads', { name: '工装', request_id: randomUUID(),
    images: [{ file_id, upload_id: randomUUID(), view_angle: 'LEFT' }] })
  const download = async url => assert.deepEqual(await (await page.request.get(url + '/download')).body(), file.buffer)
  const check = async (positions, assets = [], owners = [a, b]) => {
    const detail = await read(path)
    const count = positions.length + assets.length
    console.log(file_id, copy, detail.usage_count, detail.usage_status, owners)
    assert.equal(detail.usage_count, count)
    assert.deepEqual(detail.canvas_locations.map(r => [r.canvas_id, r.card_id, r.alternative_id ?? '']).sort(), positions.sort())
    assert.deepEqual(detail.asset_locations.map(r => r.asset_id).sort(), assets.sort())
    assert.deepEqual(Object.keys(detail.projects).sort(), owners.sort())
    assert.equal(detail.usage_status, count ? 'in_use' : 'unused')
    assert.equal(detail.deletion_project_id, count ? null : b)
    if (count) assert.equal((await page.request.delete(path + '?project_id=' + b)).status(), 409)
    await download(path)
    await download(studio + '/files/' + copy)
  }
  const tail = [[second.id, content.id, ''], [free.id, content.id, '']]
  const other = [[next.id, 'ref', ''], [next.id, content.id, ''], [next.id, 'extra', 'also'], ...tail]
  const all = [[canvas.id, content.id, ''], [canvas.id, mixed.id, ''], ...other]
  await check(all, [actor.id, role.id])
  const { review } = await send(photos + '/' + id + '/removal')
  await send(photos + '/' + id + '?review=' + review, undefined, 'DELETE')
  await check(all, [role.id])
  await send(looks + '/' + look.id + '/remove', look)
  await check(all)
  await page.goto(origin + '/files')
  const preview = await read(target + '/discard-preview')
  await send(target + '?token=' + preview.token + '&canvas_id=' + canvas.id, undefined, 'DELETE')
  for (const url of [target, canvasPath]) assert.equal((await page.request.get(url)).status(), 404)
  await check(other)
  const remove = async ({ url }) => {
    const current = await read(url)
    await send(url + (url.includes('?') ? '&' : '?') + 'expected_revision=' + current.revision, undefined, 'DELETE')
    assert.equal((await page.request.get(url)).status(), 404)
  }
  const unbound = await read(next.url)
  unbound.document.cards = unbound.document.cards.filter(c => c.id !== 'ref')
  unbound.document.edges = []
  unbound.document.input_order = {}
  await save(next.url, unbound, [])
  await check(other.filter(([, card]) => card !== 'ref'))
  const unpicked = await read(next.url)
  unpicked.document.cards.find(c => c.id === 'extra').alternatives = []
  await save(next.url, unpicked, [])
  await check([[next.id, content.id, ''], ...tail])
  await remove(next)
  await check(tail)
  await send(membership(a), undefined, 'DELETE')
  await check(tail, [], [b])
  await remove(second)
  await check([[free.id, content.id, '']], [], [b])
  await remove(free)
  await check([], [], [b])
  await page.goto(origin + '/projects/' + b + '?tab=files')
  await page.getByRole('button', { name: '预览' + name }).click()
  const modal = page.getByRole('dialog')
  await modal.getByRole('button', { name: '删除文件', exact: true }).click()
  const accepted = page.waitForResponse(r => new URL(r.url()).pathname === new URL(path).pathname && r.request().method() === 'DELETE')
  await modal.getByRole('button', { name: '确认删除' }).click()
  const response = await accepted
  assert.equal(response.status(), 200)
  const { keys } = await verifyFileCleanup({ page, read, url: path, id: file_id, response })
  console.log('清理对象', keys)
  assert.equal((await read(path)).deletion_status, 'deleted')
  assert.equal((await page.request.get(path + '/download')).status(), 410)
  await download(studio + '/files/' + copy)
  verifyTraffic(await read(controls))
}
