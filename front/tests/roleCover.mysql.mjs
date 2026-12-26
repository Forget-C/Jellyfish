import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
process.env.S05A_NO_GENERATION = '1'
const port = Number(process.env.PROFILE_LOOK_PORT ?? 28119)
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t19-', port, apiPort: process.env.PROFILE_LOOK_PORT ? port + 1 : 29119, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan', 'lime', 'gold', 'pink', 'blue'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90, 100, 110, 120, 130].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const actors = await Promise.all(['江涛', '吴凡'].map(name => send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name,
  })))
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { project_id: project.id, file: files[5] },
  })
  assert.ok(upload.ok())
  const photo = await send(studio + '/entities/actor/' + actors[1].id + '/images', {
    file_id: (await upload.json()).data.id, view_angle: 'FRONT',
  })
  const references = [{ role: 'identity', source_kind: 'actor', source_id: actors[1].id,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }]
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', references,
  })
  const empty = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '周青',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  const tasks = api + '/api/v1/film/tasks'
  const profiles = () => Promise.all([entity, ...actors.map(actor => studio + '/entities/actor/' + actor.id)]
    .map(path => send(path + '/images')))

  const original = await profiles()
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: project.id, index: 0, title: '归航', raw_text: '江涛回来了。',
  })
  const unchanged = () => Promise.all([send(tasks), send(studio + '/chapters/' + chapter.id),
    send(studio + '/projects/' + project.id + '/story-identities')])
  const before = await unchanged()
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await click('林渡')
    await click('定妆照')
  }
  page.setDefaultTimeout(8000)
  const home = origin + '/projects/' + project.id + '?tab=roles'
  const card = page.locator('article').filter({ hasText: '林渡' })
  await page.goto(home)
  await card.getByText('未选角 · 0 套造型').waitFor()
  await card.getByText('暂无封面').waitFor()
  await open()
  const batches = [['工装', files.slice(0, 3)], ['晚宴', files.slice(3, 5)]]
  for (const [i, [name, batch]] of batches.entries()) {
    await click('新建定妆照')
    await page.getByRole('textbox', { name: '套名' }).fill(name)
    await page.getByLabel('上传图片', { exact: true }).setInputFiles(batch)
    await page.getByText('已上传，尚未应用', { exact: true }).nth(batch.length - 1).waitFor()
    await page.getByRole('radio', { name: '侧面' }).last().check()
    await click('保存定妆照')
    await page.getByRole('button', { name, pressed: true }).waitFor()
    if (i) continue
    const actor = actors[i]
    await page.getByRole('group', { name: /图片/ }).filter({ has: page.getByText('主图', { exact: true }) })
      .getByRole('button', { name: '记录实际演员' }).click()
    await page.getByRole('radio', { name: actor.name, exact: true }).check()
    await click('确认记录')
    await page.getByText('实际演员 · ' + actor.name, { exact: true }).waitFor()
  }
  const saved = await send(url)
  const primary = name => saved.find(item => item.name === name).images.find(item => item.is_primary).file_id
  const work = primary('工装')
  const dinner = primary('晚宴')
  const ids = [...saved.flatMap(look => look.images.map(image => image.file_id)), photo.file_id]
  const file = id => studio + '/files/' + id
  const usage = () => Promise.all(ids.map(async id => {
    const { usage_count, usages, asset_locations } = await send(file(id))
    assert.ok(usage_count > 0 && asset_locations.length > 0)
    return { usage_count, usages, asset_locations }
  }))
  const pending = await send(url + '/prepare', { name: '雨夜', request_id: crypto.randomUUID() })
  assert.equal((await page.request.put(url + '/preferred', {
    data: { look_id: pending.id, expected_look_id: null },
  })).status(), 409)
  const suit = saved.find(item => item.name === '工装')
  const side = suit.images.find(image => !image.is_primary)
  const loan = studio + '/entities/character/' + empty.id + '/looks/borrowed'
  await send(loan, { source_character_id: role.id, look_id: suit.id, image_id: side.id, file_id: side.file_id, purpose: '袖口' })
  const borrowed = await send(loan)
  assert.equal(borrowed[0].image_id, side.id)
  const initial = await usage()
  const prefer = async (name, clear = false) => {
    await open()
    await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
    const result = page.waitForResponse(r => r.url().endsWith('/preferred'))
    await click(clear ? '取消常用造型' : '设为常用造型')
    assert.equal((await result).status(), 200)
    await page.goto(home)
    await click('林渡')
    const selected = page.getByRole('button', { pressed: true, name: clear ? /^(工装|晚宴)$/ : name })
    await selected.waitFor()
    const preferred = page.getByText('常用', { exact: true })
    if (!clear) await preferred.waitFor()
    assert.equal(await preferred.count(), clear ? 0 : 1)
    assert.deepEqual(await send(url), saved.map(item => ({ ...item, preferred: !clear && item.name === name })))
    assert.deepEqual(await send(loan), borrowed)
    console.log('preferred', clear ? null : name, 'borrowed', side.id)
  }
  const cast = async (current, next) => {
    await page.goto(home)
    await click('林渡')
    await click('默认演员 · ' + current)
    await page.getByRole('radio', { name: next || '解除选角', exact: true }).check()
    const result = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
    await click('保存选角')
    assert.equal((await result).status(), 200)
  }
  const check = async (actor, source, id) => {
    await page.goto(home)
    await card.getByText(actor + ' · 2 套造型').waitFor()
    const blank = page.locator('article').filter({ hasText: '周青' })
    await blank.getByText('暂无封面').waitFor()
    assert.equal(await blank.locator('img').count(), 0)
    await card.getByText(source, { exact: true }).waitFor()
    const image = card.locator('img[src*="' + id + '"]')
    await image.waitFor()
    await image.evaluate(node => node.decode())
    assert.equal((await send(entity)).default_actor_id, actors.find(item => item.name === actor)?.id ?? null)
    console.log(actor, source, id)
  }
  const list = studio + '/entities/character?project_id=' + project.id + '&has_cover='
  assert.deepEqual((await send(list + 'true')).items.map(item => item.id), [role.id])
  assert.deepEqual((await send(list + 'false')).items.map(item => item.id), [empty.id])
  await prefer('工装')
  await check('未选角', '常用 · 工装 · 江涛', work)
  await cast('未选角', '江涛')
  await check('江涛', '常用 · 工装 · 江涛', work)
  await cast('江涛', '吴凡')
  await check('吴凡', '人选不同 · 常用 · 工装 · 江涛', work)
  await send(controls, { unavailable_media_key: 'files/' + work + '.png' })
  try {
    await check('吴凡', '演员主图', photo.file_id)
    await cast('吴凡', '江涛')
    await check('江涛', '晚宴 · 实际演员未记录', dinner)
  } finally {
    await send(controls, { unavailable_media_key: null })
  }
  await prefer('晚宴')
  await check('江涛', '常用 · 晚宴 · 实际演员未记录', dinner)
  await cast('江涛', '吴凡')
  await check('吴凡', '常用 · 晚宴 · 实际演员未记录', dinner)
  await prefer('晚宴', true)
  await check('吴凡', '演员主图', photo.file_id)
  await cast('吴凡', null)
  await page.goto(home)
  await card.getByText('未选角 · 2 套造型').waitFor()
  assert.deepEqual(await send(url), saved)
  assert.deepEqual((await send(entity)).references, references)
  assert.deepEqual(await profiles(), original)
  assert.deepEqual(await usage(), initial)
  const originals = new Set()
  for (const id of ids) {
    const bytes = await (await page.request.get(file(id) + '/download')).body()
    const match = files.findIndex(item => item.buffer.equals(bytes))
    assert.ok(match >= 0)
    originals.add(match)
    assert.equal((await page.request.delete(file(id))).status(), 409)
  }
  assert.equal(originals.size, files.length)
  const client = await device()
  assert.equal((await client.request.put(studio + '/entities/character/' + empty.id + '/looks/preferred',
    { data: { look_id: saved[0].id, expected_look_id: null } })).status(), 404)
  const set = (browser, id, expected = null) => browser.request.put(url + '/preferred',
    { data: { look_id: id, expected_look_id: expected } })
  assert.equal((await set(client, crypto.randomUUID())).status(), 404)
  assert.equal((await client.request.put(url + '/preferred', { data: { look_id: null } })).status(), 422)
  const results = await Promise.all([set(page, saved[0].id), set(client, saved[1].id)])
  const statuses = results.map(r => r.status())
  console.log('concurrent', statuses)
  assert.deepEqual([...statuses].sort(), [200, 409])
  const winner = saved[statuses.indexOf(200)]
  assert.deepEqual((await send(url)).filter(row => row.preferred).map(row => row.id), [winner.id])
  await send(controls, { subject: ['other', 'admin'] })
  try {
    assert.equal((await set(client, null, winner.id)).status(), 404)
    assert.equal((await client.request.get(file(work) + '/download')).status(), 404)
  } finally {
    await send(controls, { subject: ['default', 'admin'] })
  }
  assert.equal((await set(page, null, winner.id)).status(), 200)
  assert.deepEqual(await send(url), saved)
  assert.deepEqual(await unchanged(), before)

  // 撤去档案照时保持同一选角，再逐套移除，空套仍可管理。
  await cast('未选角', '吴凡')
  await check('吴凡', '演员主图', photo.file_id)
  assert.ok((await page.request.delete(loan + '/' + side.id)).ok())
  await send(controls, { unavailable_media_key: 'files/' + photo.file_id + '.png' })
  try {
    for (const [index, look] of saved.entries()) {
      await page.goto(home)
      await card.getByText('吴凡 · ' + (2 - index) + ' 套造型').waitFor()
      const id = primary(look.name)
      await card.locator('img[src*="' + id + '"]').evaluate(node => node.decode())
      await card.getByText(look.id === suit.id ? '人选不同 · 工装 · 江涛' : '晚宴 · 实际演员未记录', { exact: true }).waitFor()
      const { tasks: _tasks, derived_from: _origin, ...body } = look
      await send(url + '/' + look.id + '/remove', body)
      console.log('removed', look.name, id)
    }
    await page.goto(home)
    await card.getByText('吴凡 · 0 套造型').waitFor()
    await card.getByText('暂无封面').waitFor()
    assert.equal(await card.locator('img').count(), 0)
    assert.equal((await send(entity)).default_actor_id, actors[1].id)
    assert.deepEqual(await send(url), [])
    await click('林渡')
    await click('定妆照')
    await page.getByRole('button', { name: '雨夜', pressed: true }).waitFor()
    await page.getByText('待制作', { exact: true }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: '设为常用造型' }).count(), 0)
    console.log('placeholder', role.id, 'pending', pending.id)
  } finally {
    await send(controls, { unavailable_media_key: null })
  }
} finally { await cleanup() }
