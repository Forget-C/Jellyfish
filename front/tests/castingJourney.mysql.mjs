import { editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a38-', port: 15338, apiPort: 18338,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const entities = studio + '/entities/'
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const create = async (kind, name, project_id = id) => {
    const item = await send(entities + kind, {
      id: crypto.randomUUID(), name, project_id,
      ...(kind === 'actor' ? { facial_features: '高鼻梁' } : kind === 'character' ? { description: '青年' } : {}),
    })
    return entities + kind + '/' + item.id
  }
  const picture = async color => {
    const png = await page.evaluate(color => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color)
    return { name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
  }
  const add = async (url, color, view_angle, project_id = id) => {
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      ...(project_id ? { project_id } : {}),
      file: await picture(color),
    } })
    assert.ok(response.ok(), await response.text())
    return send(url + '/images', { file_id: (await response.json()).data.id, view_angle })
  }
  const library = await create('actor', '江涛', null)
  const libId = (await send(library)).id
  const photo = await add(library, 'green', 'FRONT', null)
  const list = async kind => (await send(entities + kind + '?project_id=' + id)).items
  const roles = origin + '/projects/' + id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  const reference = { role: 'identity', source_kind: 'actor', source_id: libId,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }
  const story = studio + '/projects/' + id + '/story-identities'
  await send(story, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', identification: '工程师', kind: 'person' },
  })
  const identities = await send(story)
  assert.equal(identities.items.length, 1)
  const url = await create('character', '林渡')
  const roleId = (await send(url)).id
  const originalFront = await add(url, 'red', 'FRONT')
  const originalSide = await add(url, 'orange', 'LEFT')
  const original = await send(url + '/images')
  const counts = async (actors, characters, cast, references) => {
    assert.equal((await list('actor')).length, actors)
    assert.equal((await list('character')).length, characters)
    const role = await send(url)
    assert.equal(role.default_actor_id, cast)
    assert.deepEqual(role.references, references)
    assert.deepEqual(await send(url + '/images'), original)
    assert.deepEqual((await send(controls)).media_calls, [])
  }
  await counts(0, 1, null, [])
  await page.goto(roles, { timeout: 60000 })
  await button('林渡').click()
  await button('默认演员 · 未选角').waitFor()
  await button('生成图片').click()
  await button('添加参考图片').click()
  await page.getByRole('menuitem', { name: '选择参考主体' }).click()
  const source = button('选择参考资源 江涛')
  await source.click()
  await source.and(page.locator('[aria-pressed=true]')).waitFor()
  await button('查看已选').click()
  await page.locator('.reference-picture .ant-image').click()
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await counts(0, 1, null, [])
  await button('应用参考').click()
  await page.locator('.asset-reference-item img[src*="' + photo.file_id + '"]').waitFor()
  await counts(0, 1, null, [])
  await button('保存长期参考').click()
  await page.getByText('长期参考已保存', { exact: true }).waitFor()
  await counts(0, 1, null, [reference])
  await button('取消').click()
  await page.goto(roles)
  await button('新建制作角色').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  const form = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  await form.getByRole('button', { name: '选择江涛', exact: true }).click()
  await form.getByRole('textbox', { name: '名称', exact: true }).fill('借图建档')
  await form.getByRole('button', { name: '导入', exact: true }).click()
  await form.waitFor({ state: 'hidden' })
  await button('借图建档').click()
  await page.getByText('资产库导入', { exact: true }).waitFor()
  assert.ok(await page.getByRole('textbox', { name: '角色设定', exact: true }).isDisabled())
  const characters = await list('character')
  const target = characters.find(item => item.name === '借图建档')
  const copy = entities + 'character/' + target.id
  const copied = await send(copy + '/images')
  assert.equal((await send(copy)).default_actor_id, null)
  assert.equal((await send(copy)).source_id, libId)
  await counts(0, 2, null, [reference])
  const open = async (p, name, look) => {
    await p.goto(roles)
    const click = label => p.getByRole('button', { name: label, exact: true }).click()
    await click(name)
    if (look) {
      await click('定妆照')
      await p.locator('button[aria-pressed]').getByText(look, { exact: true }).click()
    }
  }
  await open(page, '林渡')
  await button('默认演员 · 未选角').click()
  await button('从资产库导入演员').click()
  await button('选择江涛').click()
  await page.getByLabel('副本名称', { exact: true }).fill('江涛甲')
  await button('导入并指定').click()
  await button('默认演员 · 江涛甲').waitFor()
  const [a] = await list('actor')
  await counts(1, 2, a.id, [reference])
  const cast = async (name, current, next) => {
    await open(page, name)
    await button('默认演员 · ' + current).click()
    await page.getByRole('radio', { name: next, exact: true }).check()
    await button('保存选角').click()
    await button('默认演员 · ' + (next === '解除选角' ? '未选角' : next)).waitFor()
  }
  await cast('借图建档', '未选角', a.name)
  assert.equal((await send(copy)).default_actor_id, a.id)
  await counts(1, 2, a.id, [reference])

  const actorImages = entities + 'actor/' + a.id + '/images'
  const portraits = await send(actorImages)
  const download = async (p, file) => {
    const response = await p.request.get(studio + '/files/' + file + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  assert.equal(new Set([photo.file_id, portraits.items[0].file_id, copied.items[0].file_id]).size, 3)
  for (const { items } of [portraits, copied]) {
    assert.equal(items.length, 1)
    assert.deepEqual(await download(page, items[0].file_id), await download(page, photo.file_id))
  }

  const looks = url + '/looks'
  const makeLook = async (name, angles) => {
    const images = []
    for (const [color, view_angle] of angles) {
      const response = await page.request.post(looks + '/uploads', { multipart: { file: await picture(color) } })
      assert.ok(response.ok(), await response.text())
      images.push({ upload_id: (await response.json()).data, view_angle })
    }
    return send(looks + '/confirm-uploads', { name, request_id: crypto.randomUUID(), images })
  }
  const work = await makeLook('工装', [['blue', 'FRONT'], ['cyan', 'FRONT'], ['purple', 'LEFT']])
  const dinner = await makeLook('晚宴', [['pink', 'BACK']])
  // 公开读取按成员编号排序，按已确认的主图和角度识别每张图。
  assert.equal(work.images.length, 3)
  assert.equal(dinner.images.length, 1)
  assert.equal(dinner.images[0].view_angle, 'BACK')
  assert.equal(dinner.images[0].actual_actor, null)
  const first = work.images.find(i => i.is_primary)
  const second = work.images.find(i => i.view_angle === 'FRONT' && !i.is_primary)
  const side = work.images.find(i => i.view_angle === 'LEFT')
  const base = looks + '/' + work.id
  await send(base + '/images/' + first.id + '/actor', { actor_id: a.id }, 'PUT')
  const material = async (kind, name, color) => {
    const resource = await create(kind, name)
    const image = await add(resource, color, 'FRONT')
    return { source_kind: kind, role: kind, source_id: (await send(resource)).id,
      source_image_id: image.id, file_id: image.file_id, view_angle: 'FRONT' }
  }
  const references = [await material('costume', '夹克', 'lime'), await material('prop', '眼镜', 'gold')]
  await editLook(send, base, { description: '短袖', references })
  const before = await send(looks)
  const b = await send(await create('actor', '吴凡'))
  await cast('林渡', a.name, b.name)
  await counts(2, 2, b.id, [reference])
  await open(page, '林渡', '工装')
  await button('保留此图用于当前选角').click()
  await page.getByText('已保留此图', { exact: true }).waitFor()
  await open(page, '林渡', '工装')
  await page.getByText('已保留此图', { exact: true }).waitFor()
  assert.equal(await button('保留此图用于当前选角').count(), 0)
  assert.deepEqual(await send(looks + '/casting-differences'), [{
    image_id: first.id, actor_id: b.id, actor_name: b.name, retained: true,
  }])
  await cast('林渡', b.name, '解除选角')
  await counts(2, 2, null, [reference])
  assert.deepEqual(await send(looks), before)
  assert.deepEqual(await send(looks + '/casting-differences'), [])

  await open(page, '借图建档')
  await button('定妆照').click()
  await button('借用定妆图片').click({ timeout: 4000 })
  await page.getByRole('dialog').getByRole('button', { name: '林渡', exact: true }).click()
  await page.getByRole('button', { name: /^工装 · 侧面 #/ }).click()
  await page.getByLabel('借用用途').fill('袖口细节')
  await button('确认借用').click()
  await button('解除借用').waitFor()
  const targetLooks = copy + '/looks'
  const borrowed = targetLooks + '/borrowed'
  const loan = { source_character_id: roleId, character_id: target.id, look_id: work.id,
    image_id: side.id, file_id: side.file_id, purpose: '袖口细节', source_name: '林渡',
    look_name: '工装', borrowed_source_name: '林渡', borrowed_look_name: '工装', view_angle: 'LEFT' }
  assert.deepEqual(await send(borrowed), [loan])
  assert.deepEqual(await send(targetLooks), [])
  await open(page, '林渡', '工装')
  await button('衍生新套').click()
  await button('选择目标角色').click()
  await page.getByRole('button', { name: new RegExp(target.id) }).click()
  await page.getByRole('textbox', { name: '新套名称' }).fill('冬装')
  const fronts = work.images.filter(i => i.view_angle === 'FRONT')
  await page.getByRole('checkbox', { name: /正面图片/ }).nth(fronts.indexOf(second)).check()
  await page.getByRole('checkbox', { name: /侧面图片/ }).check()
  await page.getByRole('checkbox', { name: /造型说明/ }).check()
  await button('保存新套').click()
  await page.getByText('新套已保存到目标角色').waitFor()
  const [winter] = await send(targetLooks)
  assert.equal(winter.description, '短袖')
  assert.deepEqual(winter.references, [])
  assert.deepEqual(winter.images.map(i => i.file_id).sort(), [second.file_id, side.file_id].sort())
  assert.ok(winter.images.every(i => i.actual_actor === null))

  // 两个独立窗口同时提交各自套别，再分别调整选择。
  const windowOptions = { viewport: { width: 1440, height: 900 } }
  const peer = await device(windowOptions)
  const edit = async (p, role, look, name, description) => {
    await open(p, role, look)
    await p.getByRole('button', { name: '编辑定妆照', exact: true }).click()
    await p.getByRole('textbox', { name: '套名', exact: true }).fill(name)
    await p.getByRole('textbox', { name: '造型说明', exact: true }).fill(description)
  }
  await Promise.all([
    edit(page, '林渡', '工装', '夏装', '薄款'),
    edit(peer, '借图建档', '冬装', '冬季制服', '加厚'),
  ])
  const save = async (p, look) => {
    const receipt = p.waitForResponse(r => r.url().endsWith('/looks/' + look.id) && r.request().method() === 'PATCH')
    await p.getByRole('button', { name: '保存定妆照', exact: true }).click()
    assert.ok((await receipt).ok())
  }
  await Promise.all([save(page, work), save(peer, winter)])
  const select = async (p, file, label, kind) => {
    const row = p.getByRole('group').filter({ has: p.locator('img[src*="' + file + '"]') })
    const receipt = p.waitForResponse(r => r.url().endsWith('/selection/' + kind))
    await row.getByRole('button', { name: label }).click()
    assert.ok((await receipt).ok())
  }
  await Promise.all([
    select(page, second.file_id, /设为正面默认图/, 'view-default'),
    select(peer, side.file_id, /设为主图/, 'primary'),
  ])
  await select(page, second.file_id, /设为主图/, 'primary')

  const fresh = await device(windowOptions)
  const { send: read } = storyboardRequests(fresh, controls)
  await open(fresh, '林渡', '夏装')
  await fresh.getByText('实际演员 · 江涛甲', { exact: true }).waitFor()
  await open(fresh, '借图建档', '冬季制服')
  await fresh.getByText(/衍生自.*林渡.*工装/).waitFor()
  await fresh.getByText('林渡 · 夏装 · 侧面').waitFor()
  assert.deepEqual(await read(borrowed), [{ ...loan, look_name: '夏装' }])
  assert.deepEqual(await read(url + '/images'), original)
  assert.deepEqual(await read(copy + '/images'), copied)
  assert.deepEqual(await read(actorImages), portraits)
  assert.equal((await read(url)).default_actor_id, null)
  assert.deepEqual((await read(url)).references, [reference])
  assert.equal((await read(copy)).default_actor_id, a.id)
  const sourceLooks = await read(looks)
  assert.equal(sourceLooks.length, 2)
  assert.deepEqual(sourceLooks.find(i => i.id === dinner.id), dinner)
  const summer = sourceLooks.find(i => i.id === work.id)
  assert.equal(summer.name, '夏装')
  assert.equal(summer.description, '薄款')
  assert.deepEqual(summer.references, references)
  assert.equal(summer.images.find(i => i.id === first.id).actual_actor.id, a.id)
  assert.deepEqual(summer.images.map(i => i.file_id), work.images.map(i => i.file_id))
  assert.deepEqual(summer.images.filter(i => i.is_primary).map(i => i.id), [second.id])
  assert.deepEqual(summer.images.filter(i => i.is_view_default).map(i => i.id).sort(), [second.id, side.id].sort())
  const derived = await read(targetLooks)
  assert.equal(derived.length, 1)
  const [uniform] = derived
  assert.equal(uniform.id, winter.id)
  assert.equal(uniform.name, '冬季制服')
  assert.equal(uniform.description, '加厚')
  assert.equal(uniform.derived_from.character_id, roleId)
  assert.equal(uniform.derived_from.look_id, work.id)
  assert.deepEqual(uniform.images.filter(i => i.is_primary).map(i => i.file_id), [side.file_id])
  assert.ok(uniform.images.every(i => i.is_view_default))
  for (const image of uniform.images) {
    const sourceImage = work.images.find(i => i.file_id === image.file_id)
    assert.notEqual(image.id, sourceImage.id)
    const file = await read(studio + '/files/' + image.file_id)
    const uses = file.usages.filter(u => u.usage_kind === 'character_look').map(u => u.source_ref)
    assert.deepEqual(uses.sort(), [image.id, sourceImage.id].sort())
  }
  for (const [image, color] of [[originalFront, 'red'], [originalSide, 'orange'], [first, 'blue'], [second, 'cyan'], [side, 'purple'],
    [dinner.images[0], 'pink'], [photo, 'green'], [references[0], 'lime'], [references[1], 'gold']]) {
    assert.deepEqual(await download(fresh, image.file_id), (await picture(color)).buffer)
  }
  for (const image of [portraits.items[0], copied.items[0]]) {
    assert.deepEqual(await download(fresh, image.file_id), (await picture('green')).buffer)
  }
  assert.deepEqual(await read(story), identities)
  const runtime = await read(controls)
  assert.deepEqual(runtime.media_calls, [])
  assert.deepEqual(runtime.calls, [])
  console.log({ id, roleId, target: target.id, actors: [a.id, b.id], work: work.id, dinner: dinner.id,
    winter: winter.id, shared: side.file_id, media: runtime.media_calls.length })
} finally {
  await cleanup()
}
