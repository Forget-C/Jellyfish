import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a16-', port: 15116, apiPort: 18116,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const a = await create('actor', '江涛')
  const b = await create('actor', '吴凡')
  const c = await create('actor', '周明')
  const role = entities + 'character/' + (await create('character', '林渡')).id
  const other = entities + 'character/' + (await create('character', '林海')).id
  const cast = actor_id => assignActor(send, role, actor_id)
  await assignActor(send, other, a.id)
  await cast(a.id)
  const looks = role + '/looks'
  const upload = async (name, width) => {
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width, height: 80 } })
    const response = await page.request.post(looks, { multipart: {
      request_id: crypto.randomUUID(), name, view_angle: 'FRONT',
      file: { name: name + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const work = await upload('工装', 100)
  const dinner = await upload('晚宴', 120)
  const member = look => looks + '/' + look.id + '/images/' + look.images[0].id
  await send(member(work) + '/actor', { actor_id: a.id }, 'PUT')
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: id, index: 0, title: '归航', raw_text: '林渡回来了。',
  })
  const reference = async (kind, name, color) => {
    await page.setContent(`<body style="background:${color}">${name}</body>`)
    const file = { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot() }
    const response = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    const file_id = (await response.json()).data.id
    const source_id = (await create(kind, name)).id
    const view_angle = 'FRONT'
    const image = await send(entities + kind + '/' + source_id + '/images', { file_id, view_angle })
    return { source_kind: kind, role: kind, source_id, source_image_id: image.id, file_id, view_angle }
  }
  const references = [await reference('costume', '大衣', 'orange'), await reference('prop', '眼镜', 'lime')]
  await editLook(send, looks + '/' + work.id, { references })
  await send(role, { expected_references: [], references }, 'PATCH')
  const read = async () => {
    assert.deepEqual((await send(role)).references, references)
    return Promise.all([looks, other, role + '/images', studio + '/chapters/' + chapter.id].map(url => send(url)))
  }
  const before = await read()
  await cast(b.id)
  const review = () => send(looks + '/casting-differences')
  const differences = await review()
  assert.deepEqual(differences, [{
    image_id: work.images[0].id, actor_id: b.id, actor_name: b.name, retained: false,
  }])
  const retain = (look, actor_id) => send(member(look) + '/retain', { actor_id }, 'PUT')
  await retain(work, b.id)
  assert.deepEqual(await review(), [{ ...differences[0], retained: true }])
  await retain(work, b.id)
  await assert.rejects(retain(dinner, b.id), /^AssertionError.*409/)
  await assert.rejects(retain({ ...dinner, images: work.images }, b.id), /^AssertionError.*404/)
  await cast(null)
  assert.deepEqual(await review(), [])
  await cast(a.id)
  assert.deepEqual(await review(), [])
  await cast(c.id)
  await assert.rejects(retain(work, b.id), /^AssertionError.*409/)
  assert.equal((await review())[0].retained, false)
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
    await page.getByText('实际演员 · 江涛', { exact: true }).waitFor()
  }
  const writes = []
  page.on('request', r => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push(new URL(r.url()).pathname)
  })
  await open()
  await page.getByText('当前默认演员 · 周明 · ' + c.id).waitFor({ timeout: 4000 })
  await button('保留此图用于当前选角').click()
  const kept = page.getByText('已保留此图', { exact: true })
  await kept.waitFor()
  await open()
  await kept.waitFor()
  assert.equal(await button('保留此图用于当前选角').count(), 0)
  assert.deepEqual(writes, [new URL(member(work)).pathname + '/retain'])
  assert.deepEqual(await read(), before)
  assert.equal((await send(role)).default_actor_id, c.id)
  assert.equal((await review())[0].retained, true)
  const next = await send(looks + '/' + work.id + '/derive', {
    request_id: crypto.randomUUID(), name: '夜班',
    images: [{ image_id: work.images[0].id, file_id: work.images[0].file_id, actor_id: a.id }],
  })
  const latest = await review()
  assert.equal(latest.length, 2)
  assert.equal(latest.find(row => row.image_id === next.images[0].id).retained, false)
  console.log(work.id, dinner.id, latest)
} finally {
  await cleanup()
}
