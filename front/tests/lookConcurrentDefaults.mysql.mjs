import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a34-', port: 15134, apiPort: 18134,
})
try {
  const clients = await Promise.all([device(), device(), device()])
  const [page] = clients
  const requests = clients.map(client => storyboardRequests(client).send)
  const [send] = requests
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  const files = new Map()
  async function upload(view_angle) {
    const index = files.size
    await page.setContent('<body style="background:hsl(' + index * 40 + ' 90% 60%)">' + index)
    const file = { name: index + '.png', mimeType: 'image/png',
      buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } }) }
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), 200, await response.text())
    const upload_id = (await response.json()).data
    files.set(upload_id, file)
    return { upload_id, view_angle }
  }
  const portrait = await upload('BACK')
  const res = await page.request.post(studio + '/files/upload', {
    multipart: { file: files.get(portrait.upload_id) },
  })
  await send(entity + '/images', { file_id: (await res.json()).data.id, view_angle: 'BACK' })
  const profile = await send(entity + '/images')
  const request_id = crypto.randomUUID()
  const candidates = [await upload('FRONT'), await upload('FRONT')]
  const attempts = await Promise.all(candidates.map((image, i) =>
    clients[i].request.post(url + '/confirm-uploads', { data: { request_id, name: '工装', images: [image] } })))
  assert.deepEqual(attempts.map(r => r.status()).sort(), [200, 409], await Promise.all(attempts.map(r => r.text())))
  const winner = attempts.findIndex(r => r.ok())
  const first = candidates[winner].upload_id
  const saved = (await attempts[winner].json()).data
  assert.deepEqual(await send(url), [saved])
  const target = url + '/' + saved.id
  const read = async () => (await send(url)).find(item => item.id === saved.id)
  const append = (image, base = target) => [base + '/uploads', { images: [image] }]
  async function race(...operations) {
    return Promise.all(operations.map((args, i) => requests[i](...args)))
  }
  const left = await upload('LEFT')
  const anotherLeft = await upload('LEFT')
  const other = await send(url + '/confirm-uploads', {
    name: '晚宴', request_id: crypto.randomUUID(), images: [portrait],
  })
  const extra = await upload('LEFT')
  const [a, b, dinner] = await race(append(left), append(anotherLeft), append(extra, url + '/' + other.id))
  const receipts = [a, b]
  assert.deepEqual(receipts.map(r => r.images.length).sort(), [2, 3])
  const primary = item => item.images.filter(i => i.is_primary).map(i => i.id)
  const defaults = item => item.images.filter(i => i.is_view_default).map(i => i.id).sort()
  const check = (item, members, cover, views) => {
    assert.deepEqual(item.images.map(i => i.id).sort(), members.toSorted())
    assert.deepEqual(primary(item), [cover])
    assert.deepEqual(defaults(item), views.toSorted())
  }
  const old = receipts.find(r => r.images.length === 2).images.find(i => i.view_angle === 'LEFT').id
  const spare = left.upload_id === old ? anotherLeft.upload_id : left.upload_id
  check(await read(), [first, old, spare], first, [first, old])
  check(dinner, [portrait.upload_id, extra.upload_id], portrait.upload_id, [portrait.upload_id, extra.upload_id])

  const select = (id, choice) => [target + '/images/' + id + '/selection/' + choice, undefined, 'PUT']
  const remove = id => [target + '/images/' + id, undefined, 'DELETE']
  const orders = []
  for (const pair of [[old, spare], [spare, old]]) {
    const results = await race(...pair.map(id => select(id, 'primary')))
    results.forEach((result, i) => check(result, [first, old, spare], pair[i], [first, old]))
    const actual = await read()
    const [cover] = primary(actual)
    assert.ok(pair.includes(cover))
    check(actual, [first, old, spare], cover, [first, old])
    orders.push(cover)
  }
  await send(...select(first, 'primary'))
  const third = await upload('LEFT')
  await send(...append(third))
  const choices = [spare, third.upload_id]
  const [one, two, removed] = await race(...choices.map(id => select(id, 'view-default')), remove(old))
  assert.deepEqual(defaults(one), [first, spare].sort())
  assert.deepEqual(defaults(two), [first, third.upload_id].sort())
  const final = await read()
  const chosen = defaults(final).find(id => id !== first)
  assert.ok(choices.includes(chosen))
  check(final, [first, ...choices], first, [first, chosen])
  const replacement = await upload('FRONT')
  await send(...select(spare, 'primary'))
  const [deleted, added] = await race(remove(first), append(replacement))
  const afterDelete = deleted.find(item => item.id === saved.id)
  const deletedFirst = !added.images.some(i => i.id === first)
  check(afterDelete, deletedFirst ? choices : [...choices, replacement.upload_id], spare,
    deletedFirst ? [chosen] : [chosen, replacement.upload_id])
  const result = await read()
  check(result, [...choices, replacement.upload_id], spare, [chosen, replacement.upload_id])
  const next = await upload('FRONT')
  const [again, removedAgain] = await race(append(next), remove(replacement.upload_id))
  const addedFirst = again.images.some(i => i.id === replacement.upload_id)
  check(again, [...choices, next.upload_id, ...(addedFirst ? [replacement.upload_id] : [])], spare,
    [chosen, addedFirst ? replacement.upload_id : next.upload_id])
  const last = await read()
  check(last, [...choices, next.upload_id], spare, [chosen, next.upload_id])
  const anotherDelete = removedAgain.find(item => item.id === saved.id)
  check(anotherDelete, addedFirst ? [...choices, next.upload_id] : choices, spare,
    addedFirst ? [chosen, next.upload_id] : [chosen])
  const reopened = storyboardRequests(await device()).send
  assert.deepEqual(await reopened(entity + '/images'), profile)
  const looks = await reopened(url)
  assert.equal(looks.length, 2)
  for (const look of [last, dinner]) {
    assert.deepEqual(looks.find(item => item.id === look.id), look)
    for (const image of look.images) {
      const download = await page.request.get(studio + '/files/' + image.file_id + '/download')
      assert.deepEqual(await download.body(), files.get(image.id).buffer)
    }
  }
  console.log({ role: role.id, winner, first, old, spare, orders, chosen, deletedFirst, addedFirst,
    removedDefault: defaults(removed.find(item => item.id === saved.id)), replacement: replacement.upload_id })
} finally {
  await cleanup()
}
