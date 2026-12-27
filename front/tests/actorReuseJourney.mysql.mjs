import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t44-', port: 38444, apiPort: 39444, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(9000)
  page.setDefaultNavigationTimeout(30000)
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '项目甲', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, {
    id: crypto.randomUUID(), name: '江涛', project_id: project.id,
    hair: '短发', age_appearance: '青年', supplementary_info: '左手', build: '高挑',
  })
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id, name }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const originals = new Map()
  const add = async (color, label, actor = local) => {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '同名.png', mimeType: 'image/png', buffer })
    await page.getByRole('dialog').filter({ has: button('确认加入档案') }).last().getByText(label, { exact: true }).click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    originals.set(color, buffer)
    return data
  }
  const front = await add('red', '正面')
  const side = await add('yellow', '侧面')
  const excluded = await add('blue', '背面')
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '少年', description: '长发，脸有旧伤', default_actor_id: local.id,
  })
  const rolePath = studio + '/entities/character/' + role.id
  const target = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '项目乙', style: '真人都市',
  })
  const submit = async (label, suffix, method = 'POST') => {
    const pending = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === method)
    await button(label).click()
    const result = await pending
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data
  }
  const menu = name => page.getByRole('menuitem', { name, exact: true })
  await reopen(local)
  await button('更多操作').click()
  await menu('进入资产库').click()
  await page.getByRole('checkbox', { name: '复制档案照 ' + excluded.id, exact: true }).uncheck()
  const library = await submit('确认入库', '/publish-to-library')
  await reopen(library)
  const importCopy = async (name) => {
    await page.goto(origin + '/projects/' + target.id + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^从资产库导入/ }).click()
    await button('选择江涛').click()
    if (name === '乙二') await button('再次导入').click()
    await page.getByText('将复制 2 张档案照').waitFor()
    await page.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    const copy = await submit('导入', '/actor/image-source')
    assert.equal(copy.source_id, library.id)
    assert.equal(copy.project_id, target.id)
    await reopen(copy)
    return copy
  }
  const first = await importCopy('乙一')
  const second = await importCopy('乙二')
  const copies = [local, library, first, second]
  const path = actor => actors + '/' + actor.id
  const snapshot = () => Promise.all(copies.map(async actor => ({
    actor: await send(path(actor)), photos: await rows(actor),
  })))
  const initial = await snapshot()
  const files = new Set()
  const download = async row => (await page.request.get(studio + '/files/' + row.file_id + '/download')).body()
  for (const [i, { actor, photos }] of initial.entries()) {
    assert.equal(actor.hair, '短发')
    assert.equal(photos.length, i ? 2 : 3)
    for (const row of photos) {
      assert.ok(!files.has(row.file_id))
      files.add(row.file_id)
      const color = row.view_angle === front.view_angle ? 'red' : row.view_angle === side.view_angle ? 'yellow' : 'blue'
      assert.ok(!i || color !== 'blue')
      assert.deepEqual(await download(row), originals.get(color))
    }
  }
  const fixed = initial[1].photos.find(row => row.is_primary)
  const reference = { role: 'identity', source_kind: 'actor', source_id: library.id,
    source_image_id: fixed.id, file_id: fixed.file_id, view_angle: fixed.view_angle }
  await send(rolePath, { expected_references: [], references: [reference] }, 'PATCH')
  const history = await send(rolePath)
  assert.equal(history.default_actor_id, local.id)
  assert.deepEqual(history.references, [reference])
  const derived = await send(path(first) + '/derive', {
    id: crypto.randomUUID(), project_id: target.id, name: '老年江涛', hair: '白发',
  })
  for (const [actor, label, source] of [
    [derived, '查看衍生出处', first], [first, '查看导入来源', library], [library, '查看入库来源', local],
  ]) {
    await reopen(actor)
    await button('更多操作').click()
    if (actor === derived) assert.equal(await menu('更新导入来源').count(), 0)
    await menu(label).click()
    const dialog = page.getByRole('dialog', { name: label, exact: true })
    await dialog.getByText(source.name, { exact: true }).waitFor()
    await dialog.getByRole('button', { name: '返回' }).click()
  }
  for (const [actor, hair] of [[local, '卷发'], [library, '黑发'], [first, '红发'], [second, '金发']]) {
    await reopen(actor)
    await page.getByRole('textbox', { name: '发型发色', exact: true }).fill(hair)
    await submit('保存设定', '/actor/' + actor.id, 'PATCH')
  }
  const extra = await add('green', '正面', library)
  const saved = await snapshot()
  assert.deepEqual(saved.map(x => x.actor.hair), ['卷发', '黑发', '红发', '金发'])
  const review = async (push) => {
    await reopen(push ? first : second)
    await button('更多操作').click()
    await menu(push ? '更新导入来源' : '从导入来源更新项目').click()
    await page.getByText(push ? '项目资源 · 乙一 → 资产库 · 江涛' : '资产库 · 江涛 → 项目资源 · 乙二', { exact: true }).waitFor()
    if (push) {
      await page.getByRole('region', { name: '发型发色', exact: true }).getByRole('button', { name: '采用项目值' }).click()
    } else {
      await page.getByRole('checkbox', { name: '追加档案照 #' + extra.id, exact: true }).check()
    }
    await button('预览更新').click()
  }
  await review(true)
  await button('取消预览').click()
  await button('返回编辑').click()
  assert.deepEqual(await snapshot(), saved)
  await review(true)
  await submit('确认更新', '/update-library-copy')
  const pushed = await snapshot()
  for (const i of [0, 2, 3]) assert.deepEqual(pushed[i], saved[i])
  assert.equal(pushed[1].actor.hair, '红发')
  assert.deepEqual(pushed[1].photos, saved[1].photos)
  await review(false)
  assert.deepEqual(await snapshot(), pushed)
  await submit('确认更新', '/update-library-copy')
  const pulled = await snapshot()
  assert.deepEqual(pulled.slice(0, 3), pushed.slice(0, 3))
  assert.equal(pulled[3].actor.hair, '金发')
  assert.deepEqual(pulled.map(x => x.actor.name), copies.map(x => x.name))
  const photos = pulled[3].photos
  assert.equal(photos.length, 3)
  const added = photos.find(row => !files.has(row.file_id))
  assert.notEqual(added.file_id, extra.file_id)
  assert.deepEqual(await download(added), originals.get('green'))
  assert.deepEqual(photos.filter(row => row !== added), saved[3].photos)
  assert.deepEqual(await send(rolePath), history)
  assert.deepEqual(await download(fixed), originals.get('red'))
  await reopen(second)
  await page.locator('.actor-feature-image img[src*="' + photos.find(row => row.is_primary).file_id + '"]').waitFor()
  // 导入关系的组合提交。改库端推荐，不改角色已固定的旧图。
  const purple = await add('purple', '正面', second)
  const prior = await snapshot()
  await reopen(second)
  await button('更多操作').click()
  await menu('更新导入来源').click()
  await page.getByRole('region', { name: '发型发色', exact: true }).getByRole('button', { name: '采用项目值' }).click()
  for (const label of ['设为主图', '设为视角默认']) {
    await page.getByRole('checkbox', { name: label + ' #' + purple.id, exact: true }).check()
  }
  await button('预览更新').click()
  await submit('确认更新', '/update-library-copy')
  const combined = await snapshot()
  for (const i of [0, 2, 3]) assert.deepEqual(combined[i], prior[i])
  assert.equal(combined[1].actor.hair, '金发')
  assert.equal(combined[1].photos.length, prior[1].photos.length + 1)
  const main = combined[1].photos.find(row => row.is_primary)
  assert.ok(main.is_view_default && main.file_id !== purple.file_id)
  assert.deepEqual(await download(main), originals.get('purple'))
  const detail = await send(studio + '/files/' + main.file_id)
  assert.ok(detail.asset_locations.some(loc => loc.asset_id === library.id && loc.image_id === main.id))
  assert.deepEqual(await send(rolePath), history)
  assert.deepEqual(await download(fixed), originals.get('red'))
  // 外貌试验按当前演员推荐主图。库图更新不会替换未同步的项目副本。
  const recommendation = async (actor, expected) => {
    await reopen(actor)
    await button('试验外貌').click()
    const photo = page.getByRole('img', { name: '参考图 1', exact: true })
    assert.ok((await photo.getAttribute('src')).includes(expected.file_id))
    recordEvidence({ actor: actor.id, recommended: expected.file_id })
  }
  await recommendation(library, main)
  await recommendation(first, saved[2].photos.find(row => row.is_primary))
  assert.deepEqual(await send(tasks), before)
  recordEvidence({ copies: copies.map(x => x.id), fixed: fixed.file_id, added: added.file_id })
} finally {
  await cleanup()
}
