import { objectMenu, reviewReferences, selectObjectGroup } from './storyboardObjectMenu.mjs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-identity-')
const api = 'http://127.0.0.1:8714', studio = `${api}/api/v1/studio`, origin = 'http://127.0.0.1:4714'
const project = 'canvas-project', chapter = 'identity-chapter'
const excerpt = '阿青进门。阿青换装。阿青离场。'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'),
    CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'),
    CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8714' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(`${studio}/generation-canvases`)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  await request(`${studio}/chapters`, 'POST', { id: chapter, project_id: project, index: 0, title: '码头', raw_text: excerpt })
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4714, strictPort: true, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  const page = await browser.newPage({ hasTouch: true })
  const sheet = page.getByRole('dialog', { name: '筛选', exact: true })
  const closeFilter = async () => {
    await sheet.getByRole('button', { name: '清除筛选' }).press('Escape')
    await sheet.waitFor({ state: 'hidden' })
  }
  page.setDefaultTimeout(15000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const base = studio + '/chapters/' + chapter
  const query = '?project_id=' + project
  const create = page.getByRole('button', { name: '创建画布', exact: true })
  const scenes = ['开场', '转场', '离场'].map((title, i) => ({
    id: 'scene-' + i, title, span: { start: i * 5, end: i * 5 + 5 },
  }))
  const until = async (url, ready) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const data = await request(url)
      if (ready(data)) return data
      await delay(150)
    }
    assert.fail('等待任务超时 ' + url)
  }
  {
    const longName = '候场的演员'.repeat(7)
    const first = '甲组。' + longName + '。甲二。甲三。甲四。甲五。甲六。甲七。'
    const text = first + '乙组。乙一。乙二。乙三。乙四。乙五。乙六。'
    await request(studio + '/chapters', 'POST', { id: 'cards', project_id: project, index: 2, title: '对象浏览', raw_text: text })
    const id = crypto.randomUUID()
    const path = studio + '/chapters/cards/storyboard-drafts/' + id
    const initial = await request(path + query, 'PUT', { revision: 0, stage: 'configure',
      source_version: createHash('sha256').update(text).digest('hex'),
      scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: first.length } },
        { id: 'b', title: '乙组', span: { start: first.length, end: text.length } }] })
    await request(path + '/object-batch' + query, 'POST', { revision: initial.revision, request_id: crypto.randomUUID(), targets: { a: null, b: null } })
    await until(path + '/cross-scene-objects' + query, data => data.items.length === 13)
    await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=cards&draft=' + id + '&step=configure')
    const section = page.getByRole('region', { name: '对象参考', exact: true })
    const cards = section.getByRole('article')
    const pagination = section.getByRole('navigation', { name: '本场对象分页' })
    await cards.first().waitFor()
    assert.equal(await cards.getByRole('checkbox').count(), 0)
    await section.getByText('待确认 7', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '管理本场对象' }).count(), 0)
    assert.ok(await cards.count() > 0)
    assert.equal(await section.getByRole('tab').count(), 0)
    for (const [width, columns] of [[1440, 3], [1170, 2], [390, 1]]) {
      await page.setViewportSize({ width, height: 900 })
      const card = cards.filter({ hasText: longName })
      await card.scrollIntoViewIfNeeded()
      const rect = await card.boundingBox()
      assert.ok(rect.height >= 128 && rect.height <= 140)
      const positions = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left))
      assert.equal(new Set(positions).size, columns)
      const thumbnail = await card.getByRole('img', { name: '人物' }).boundingBox()
      assert.ok(thumbnail.width >= 80 && thumbnail.width <= 88)
      assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth))
      await page.screenshot({ path: join(output, 'reference-' + width + '.png') })
    }
    await section.getByRole('button', { name: '更多操作', exact: true }).tap()
    const reviewItem = page.getByRole('menuitem', { name: '核对身份与参考' })
    await reviewItem.waitFor()
    assert.equal(await page.getByRole('menuitem', { name: '跨场对象' }).count(), 0)
    await page.keyboard.press('Escape')
    await reviewItem.waitFor({ state: 'hidden' })
    const filter = section.getByRole('button', { name: '筛选', exact: true })
    await filter.tap()
    await sheet.getByLabel('全部关联').tap()
    await page.getByText('未关联', { exact: true }).last().tap()
    await sheet.getByRole('button', { name: '清除筛选' }).tap()
    await closeFilter()
    await filter.and(page.locator(':focus')).waitFor()
    await section.getByRole('button', { name: '批量确认', exact: true }).tap()
    const firstCheck = cards.first().getByRole('checkbox')
    assert.ok(await firstCheck.isChecked())
    await firstCheck.tap()
    assert.equal(await firstCheck.isChecked(), false)
    await section.getByRole('button', { name: '取消', exact: true }).tap()
    await page.setViewportSize({ width: 1440, height: 710 })
    await section.getByRole('button', { name: '筛选' }).click()
    await page.getByLabel('全部类型').click()
    await page.getByText('人物', { exact: true }).last().click()
    await closeFilter()
    const capacity = await cards.count()
    await pagination.getByRole('button', { name: '下一页' }).click()
    const last = section.getByRole('article', { name: '甲七 · 待确认' })
    await last.getByRole('button', { name: '编辑' }).focus()
    await page.getByRole('button', { name: '查看场次 · 乙组' }).click()
    await section.getByText('乙一', { exact: true }).waitFor()
    assert.equal(await cards.count(), Math.min(capacity, 6))
    assert.equal(await pagination.count(), Number(capacity < 6))
    await page.getByRole('button', { name: '查看场次 · 甲组' }).click()
    await last.waitFor()
    assert.ok(await last.getByRole('button', { name: '编辑' }).evaluate(node => node.getBoundingClientRect().bottom <= innerHeight))
    assert.equal(await cards.count(), 7 - capacity)
    await last.getByRole('button', { name: '编辑' }).press('Enter')
    await page.getByLabel('甲七的项目参考').waitFor()
    await page.getByRole('button', { name: '返回对象列表' }).click()
    await last.getByRole('button', { name: '编辑' }).and(page.locator(':focus')).waitFor()
    await section.getByRole('button', { name: '批量确认', exact: true }).click()
    await section.getByText('已选 7', { exact: true }).waitFor()
    await last.getByRole('checkbox').uncheck()
    await section.getByRole('button', { name: '确认（6）' }).click()
    await section.getByRole('tab', { name: '待确认 1', selected: true }).waitFor()
    await section.getByRole('tab', { name: '已确认 6' }).click()
    assert.equal(await cards.getByRole('checkbox').count(), 0)
    assert.equal((await request(path + query)).contexts.a.objects.length, 6)
  }
  // 跳过是场次决定；放弃候选和移除对象均不代替跳过。
  {
    const text = '阿青进门。甲组。甲一。甲二。乙组。乙一。乙二。'
    await request(studio + '/chapters', 'POST', { id: 'skip', project_id: project, index: 1, title: '跳过', raw_text: text })
    const id = crypto.randomUUID()
    const path = studio + '/chapters/skip/storyboard-drafts/' + id
    const read = () => request(path + query)
    const draft = { stage: 'configure', source_version: createHash('sha256').update(text).digest('hex'),
      scenes: [{ id: 'door', title: '开门', span: { start: 0, end: 5 } },
        { id: 'a', title: '甲组', span: { start: 5, end: 14 } },
        { id: 'b', title: '乙组', span: { start: 14, end: text.length } }] }
    await request(path + query, 'PUT', { ...draft, revision: 0 })
    await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=skip&draft=' + id)
    const button = name => page.getByRole('button', { name, exact: true })
    const edit = objectMenu(page)
    const more = async name => {
      await page.getByRole('region', { name: '对象参考', exact: true }).getByRole('button', { name: '更多操作', exact: true }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    const commit = async action => {
      const done = page.waitForResponse(res => res.url().includes('/context?') && res.request().method() === 'PUT')
      await action()
      assert.ok((await done).ok())
    }
    const generate = button('生成本场分镜')
    const range = page.getByRole('navigation', { name: '场次范围' })
    const viewport = page.viewportSize()
    await page.setViewportSize({ width: 1024, height: 440 })
    await commit(() => button('跳过对象参考').click())
    await page.getByText('已跳过对象参考，可直接生成分镜').waitFor()
    await page.setViewportSize(viewport)
    await page.reload()
    await edit.waitFor()
    assert.equal((await read()).contexts.door.skipped_objects, true)
    await range.getByText('已跳过', { exact: true }).waitFor()
    await button('批量提取对象').click()
    await button('提取所选（2 场）').click()
    await range.getByText('待确认', { exact: true }).nth(1).waitFor()
    assert.deepEqual(Object.keys((await read()).object_task_ids).sort(), ['a', 'b'])
    await button('查看场次 · 甲组').click()
    await button('批量确认').click()
    await button('确认（2）').click()
    await page.getByText('已确认 2', { exact: true }).waitFor()
    const confirmed = await read()
    await more('跳过对象参考')
    const skip = page.getByRole('dialog', { name: '跳过本场对象参考' })
    await skip.getByText(/清除.*2.*重新生成/).waitFor()
    await skip.getByRole('button', { name: /取.*消/ }).click()
    assert.equal((await read()).revision, confirmed.revision)
    await request(api + '/test/runtime-controls', 'POST', { group_description: '换装后' })
    await button('重新提取').click()
    await page.getByRole('tab', { name: '待确认 0 · 有更新 2' }).waitFor()
    await commit(() => more('放弃剩余候选'))
    await request(api + '/test/runtime-controls', 'POST', { group_description: '' })
    const kept = await read()
    assert.deepEqual(kept.contexts.a.objects, confirmed.contexts.a.objects)
    assert.equal(kept.contexts.a.skipped_objects, false)
    const remove = async name => {
      await button('更多操作：' + name).click()
      await page.getByRole('menuitem', { name: '删除对象' }).click()
      await commit(() => button('确认删除').click())
    }
    await remove('甲二')
    assert.deepEqual((await read()).contexts.a.objects, [confirmed.contexts.a.objects[0]])
    await remove('甲一')
    await page.reload()
    await generate.waitFor()
    assert.equal((await read()).contexts.a.skipped_objects, false)
    await button('查看场次 · 乙组').click()
    await page.getByRole('article', { name: '乙一 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
    await page.getByRole('tab', { name: '已确认 1' }).click()
    await remove('乙一')
    await page.reload()
    await edit.waitFor()
    const blocked = await read()
    assert.equal(blocked.contexts.b.skipped_objects, false)
    assert.ok(blocked.blocked_scenes.b)
    assert.equal(await generate.count(), 0)
    await button('查看乙二详情').waitFor()
    const saving = page.waitForRequest(req => req.method() === 'PUT' && req.url().includes('/context?'))
    await commit(() => more('跳过对象参考'))
    await generate.waitFor()
    const skipped = await read()
    assert.equal(skipped.contexts.b.skipped_objects, true)
    const headers = { 'X-Storyboard-Window': (await saving).headers()['x-storyboard-window'] }
    const invalid = await page.request.put(path + '/context' + query, { headers, data: {
      revision: skipped.revision, scene_id: 'a', scope: 'remove_object', object_id: confirmed.contexts.a.objects[0].id,
    } })
    assert.equal(invalid.status(), 409)
    const changed = await page.request.put(path + query, { headers, data: { ...draft, revision: skipped.revision,
      scenes: [{ ...draft.scenes[0], span: { start: 0, end: 4 } }, ...draft.scenes.slice(1)] } })
    assert.ok(changed.ok())
    await page.reload()
    await range.getByRole('group', { name: '场次 1' }).getByText('未提取', { exact: true }).waitFor()
    await range.getByRole('group', { name: '场次 3' }).getByText('已跳过', { exact: true }).waitFor()
  }
  for (const batch of [false, true]) {
    const id = crypto.randomUUID()
    const path = base + '/storyboard-drafts/' + id
    const draft = await request(path + query, 'PUT', { revision: 0, name: batch ? '批量' : '逐场',
      stage: 'configure', source_version: createHash('sha256').update(excerpt).digest('hex'), scenes })
    await request(path + '/object-batch' + query, 'POST', { revision: draft.revision, request_id: crypto.randomUUID(),
      targets: Object.fromEntries(scenes.map(scene => [scene.id, null])) })
    const review = path + '/cross-scene-objects' + query
    const { items, revision } = await until(review, data => data.items.length === 3)
    const decisions = Object.fromEntries(items.map(({ task_id, candidate }, i) => [candidate.id, {
      task_id, story_id: items[0].candidate.id, asset_id: i === 1 ? 'costume-character' : 'object-browser-character',
      image_file_id: i === 1 ? 'costume-image' : 'object-browser-image',
    }]))
    await request(review, 'POST', { revision, decisions })
    await request(path + '/video-model' + query, 'PUT', {
      revision: (await request(path + query)).revision, model_id: 'story-video-model',
    })
    await page.goto(origin + '/api/v1/studio/generation-canvases')
    for (const scene of batch ? [null] : scenes.toReversed()) {
      const current = await request(path + query)
      const status = await page.evaluate(async ({ url, revision, scene_id }) => {
        const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision, scene_id }) })
        return response.status
      }, { url: path.replace(api, origin) + '/generate' + query, revision: current.revision, scene_id: scene?.id })
      assert.equal(status, 200)
      await until(path + query, data => data.runs.every(run => run.status === 'succeeded'))
    }
    const state = await request(path + query)
    assert.equal(state.runs.length, 3)
    await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + id)
    assert.equal(state.conflicts?.length ?? 0, 0)
    await create.click()
    await page.waitForURL('**/canvases/' + state.canvas_id)
    const { document } = await request(studio + '/generation-canvases/' + state.canvas_id + query)
    const { storyboard, cards, display_titles } = document
    const card = key => cards.find(c => c.id === key)
    assert.equal(storyboard.shots.length, 3)
    assert.equal(storyboard.objects.length, 1)
    assert.equal(cards.filter(c => c.type === 'content.character').length, 1)
    const [shared] = storyboard.objects
    assert.deepEqual(storyboard.origins[shared.description_card_id].sources.map(s => s.start), [0, 5, 10])
    assert.equal(cards.filter(c => c.type === 'reference.character').length, 2)
    assert.equal(cards.filter(c => c.type === 'content.image').length, 2)
    for (const [i, shot] of storyboard.shots.entries()) {
      assert.deepEqual(shot.object_ids, [shared.object_id])
      assert.deepEqual(shot.segments.map(segment => segment.object_ids), [[shared.object_id]])
      assert.deepEqual(shot.reference_uses.map(use => use.object_id), [shared.object_id])
      const binding = card(shot.card_id).input_bindings.find(b => b.input_port === 'participant')
      assert.equal(binding.source.card_id, shared.description_card_id)
      const ref = card(shot.reference_overrides?.[shared.object_id] || shared.reference_card_id)
      assert.equal(ref.name_binding.card_id, shared.description_card_id)
      assert.equal(card(ref.image_binding.source.card_id).file_id, i === 1 ? 'costume-image' : 'object-browser-image')
      const note = cards.find(c => display_titles['card:' + c.id] === scenes[i].title + ' · 阿青')
      assert.equal(note?.text, ['阿青进门。', '阿青换装。', '受伤的阿青'][i])
      assert.deepEqual(storyboard.origins[note.id].applicability.shot_ids, [shot.shot_id])
      assert.deepEqual(storyboard.origins[note.id].sources.map(s => s.start), [i * 5])
    }
  }
  // 前两场明确共用身份，第三场另立同名身份并复用同一图片，第四场由分镜补充，未确认不交付。
  const mixed = excerpt + '阿青进门。'
  await request(base, 'PATCH', { expected_basis_version: (await request(base)).basis_version, raw_text: mixed })
  const id = crypto.randomUUID()
  const path = base + '/storyboard-drafts/' + id
  const draft = await request(path + query, 'PUT', { revision: 0, name: '同名异人',
    stage: 'configure', source_version: createHash('sha256').update(mixed).digest('hex'),
    scenes: [...scenes, { id: 'unknown', title: '未确认', span: { start: 15, end: 20 } }] })
  await request(path + '/object-batch' + query, 'POST', { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  const { items, revision } = await until(review, data => data.items.length === 3)
  const decisions = Object.fromEntries(items.map(({ task_id, candidate }, i) => [candidate.id, {
    task_id, story_id: i === 2 ? candidate.id : items[0].candidate.id,
    asset_id: 'object-browser-character', image_file_id: 'object-browser-image',
  }]))
  await request(review, 'POST', { revision, decisions })
  const address = origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + id
  await page.goto(address)
  await page.getByRole('button', { name: '生成分镜（4 场）' }).click()
  const state = await until(path + query, data => data.runs.length === 4 && data.runs.every(r => r.status === 'succeeded'))
  assert.equal(state.conflicts?.length ?? 0, 0)
  await page.getByText('待创建画布', { exact: true }).waitFor()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await page.reload()
  await page.getByRole('button', { name: /同名异人.*待创建画布/ }).click()
  await create.waitFor()
  assert.equal(await page.getByText(/待整合确认|逐项确认|分别保留/).count(), 0)
  const delivery = page.waitForRequest(req => req.url().includes('/deliver?'))
  await create.click()
  assert.ok(!('choices' in (await delivery).postDataJSON()))
  await page.waitForURL('**/canvases/' + state.canvas_id)
  const { document } = await request(studio + '/generation-canvases/' + state.canvas_id + query)
  const { objects, shots } = document.storyboard
  const card = key => document.cards.find(c => c.id === key)
  assert.equal(new Set(objects.map(o => o.object_id)).size, 2)
  assert.equal(new Set(objects.map(o => o.reference_card_id)).size, 2)
  assert.equal(document.cards.filter(c => c.type === 'content.image').length, 2)
  assert.deepEqual(shots.map(s => s.object_ids), [[objects[0].object_id], [objects[0].object_id], [objects[1].object_id], []])
  assert.equal(card(objects[1].description_card_id).name, '阿青（2）')
  const injury = document.cards.find(item => item.text === '受伤的阿青')
  assert.deepEqual(document.storyboard.origins[injury.id].applicability.shot_ids, [shots[2].shot_id])
  assert.deepEqual(shots[3].reference_uses ?? [], [])
  for (const object of objects) {
    const reference = card(object.reference_card_id)
    assert.equal(reference.name_binding.card_id, object.description_card_id)
    assert.equal(reference.image_binding?.file_id, 'object-browser-image')
  }
  // 单场先确认五人，重开后跨场管理和本场核对都只剩另外三人。
  const group = '甲组。甲成员01。甲成员02。甲成员03。甲成员04。甲成员05。甲成员06。甲成员07。甲成员08。'
  await request(base, 'PATCH', { expected_basis_version: (await request(base)).basis_version, raw_text: group })
  const groupId = crypto.randomUUID()
  const groupPath = base + '/storyboard-drafts/' + groupId
  const readGroup = () => request(groupPath + query)
  await request(groupPath + query, 'PUT', { revision: 0, name: '分批确认', stage: 'configure',
    source_version: createHash('sha256').update(group).digest('hex'),
    scenes: [{ id: 'group', title: '合影', span: { start: 0, end: group.length } }] })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + groupId)
  const button = name => page.getByRole('button', { name, exact: true })
  const check = name => page.getByRole('checkbox', { name, exact: true })
  await reviewReferences(page)
  await button('提取对象').click()
  await page.getByLabel('甲成员01的项目参考').click()
  await page.getByText('已有角色', { exact: true }).click()
  await button('批量确认').click()
  for (const name of ['甲成员02', '甲成员03', '甲成员04']) await check('选择' + name).uncheck()
  await button('确认（5）').click()
  await objectMenu(page).waitFor()
  const first = (await readGroup()).contexts.group.objects
  assert.deepEqual(first.map(item => item.name), ['甲成员01', '甲成员05', '甲成员06', '甲成员07', '甲成员08'])
  assert.equal(first[0].image_file_id, 'object-browser-image')
  assert.equal(first[1].description, '甲组服装')
  const references = page.getByRole('region', { name: '对象参考', exact: true })
  const tab = name => references.getByRole('tab', { name, exact: true })
  await tab('待确认 3').click()
  assert.equal(await references.getByRole('article').count(), 3)
  await tab('已确认 5').click()
  const portrait = references.getByRole('img', { name: '甲成员01已选参考图' })
  await portrait.evaluate(node => node.decode())
  await portrait.click()
  const preview = page.getByRole('dialog', { name: '甲成员01已选参考图' })
  await preview.getByRole('button').first().waitFor()
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await references.getByRole('button', { name: '放大甲成员01已选参考图' }).and(page.locator(':focus')).waitFor()
  await references.getByRole('button', { name: '筛选' }).click()
  await page.getByLabel('全部关联').click()
  await page.getByText('已关联', { exact: true }).last().click()
  await closeFilter()
  assert.equal(await references.getByRole('article').count(), 1)
  await page.reload()
  await button('全场对象管理').click()
  await button('批量确认（3）').waitFor()
  const crossReview = groupPath + '/cross-scene-objects' + query
  const remaining = async () => (await request(crossReview)).items.filter(item => !item.adopted).map(item => item.candidate.name)
  assert.deepEqual(await remaining(), ['甲成员02', '甲成员03', '甲成员04'])
  await selectObjectGroup(page, '甲成员02')
  await button('确认对象').click()
  await button('批量确认（2）').waitFor()
  await button('返回').click()
  await reviewReferences(page)
  await page.getByText('2 个对象', { exact: true }).waitFor()
  assert.equal(await check('选择甲成员03').count(), 0)
  assert.equal(await check('选择甲成员04').count(), 0)
  await button('批量确认').click()
  await check('选择甲成员04').uncheck()
  await button('确认（1）').click()
  await button('生成分镜（1 场）').click()
  const generated = await until(groupPath + query, data => data.runs[0]?.status === 'succeeded')
  const adopted = generated.contexts.group.objects
  assert.deepEqual(adopted.slice(0, 5), first)
  assert.deepEqual(adopted.slice(5).map(item => item.name), ['甲成员02', '甲成员03'])
  assert.deepEqual(await remaining(), ['甲成员04'])
  await button('拍摄准备').click()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '甲成员04')
  await button('批量确认（1）').click()
  const beforeCancel = await readGroup()
  await button('确认（1）').click()
  await page.getByText('直接影响 · 合影', { exact: true }).waitFor()
  await page.getByRole('dialog', { name: '核对改稿影响' }).getByRole('button', { name: /取.*消/ }).click()
  assert.equal((await readGroup()).revision, beforeCancel.revision)
  assert.ok(await check('选择合影 · 甲成员04').isChecked())
  await button('取消').click()
  await button('返回').click()
  await reviewReferences(page)
  await button('放弃候选').click()
  await button('保存对象参考').click()
  await objectMenu(page).waitFor()
  await page.reload()
  await button('全场对象管理').click()
  await page.getByRole('button', { name: /已确认 7\/7/ }).waitFor()
  const final = await readGroup()
  assert.deepEqual(final.contexts.group.objects, adopted)
  assert.equal(final.runs[0].task_id, generated.runs[0].task_id)
  // 重提只找到了原先放弃的一人，核对时仍能看到先前确认的七人。
  await request(api + '/test/runtime-controls', 'POST', { group_members: ['甲成员04'] })
  await button('返回').click()
  await reviewReferences(page)
  await button('更新对象').click()
  await page.getByText('甲成员04', { exact: true }).waitFor()
  const refreshed = await request(crossReview)
  assert.deepEqual(refreshed.items.filter(item => item.adopted).map(item => item.candidate.id), adopted.map(item => item.id))
  await button('确认').click()
  await button('确认改稿').click()
  await objectMenu(page).waitFor()
  const updated = await readGroup()
  assert.deepEqual(updated.contexts.group.objects.slice(0, 7), adopted)
  assert.equal(updated.contexts.group.objects[7].name, '甲成员04')
  assert.equal(updated.runs.length, 0)
  assert.deepEqual(await remaining(), [])
  // 已有身份、同名异人、纯文字和更换过主图的项目参考混排。
  const firstGroup = '甲组。甲成员06。甲成员07。'
  const secondGroup = '丁组。甲成员06。甲成员07。花瓶。铜灯。茶杯。砚台。木盒。游客。'
  await request(api + '/test/runtime-controls', 'POST', { group_members: [] })
  await request(base, 'PATCH', { expected_basis_version: (await request(base)).basis_version, raw_text: firstGroup + secondGroup })
  const safeId = crypto.randomUUID()
  const safePath = base + '/storyboard-drafts/' + safeId
  const readSafe = () => request(safePath + query)
  const safeReview = safePath + '/cross-scene-objects' + query
  const safeDraft = await request(safePath + query, 'PUT', { revision: 0, name: '安全勾选', stage: 'configure',
    source_version: createHash('sha256').update(firstGroup + secondGroup).digest('hex'),
    scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: firstGroup.length } },
      { id: 'd', title: '丁组', span: { start: firstGroup.length, end: firstGroup.length + secondGroup.length } }] })
  await request(safePath + '/object-batch' + query, 'POST', { revision: safeDraft.revision, request_id: crypto.randomUUID(), targets: { a: null } })
  const known = await until(safeReview, data => data.items.length === 2)
  const linked = await request(safeReview, 'POST', { revision: known.revision, safe_only: true,
    decisions: Object.fromEntries(known.items.map(item => [item.candidate.id, { task_id: item.task_id, story_id: item.story_id }])) })
  await request(safePath + '/object-batch' + query, 'POST', { revision: linked.revision, request_id: crypto.randomUUID(), targets: { d: null } })
  await until(safeReview, data => data.items.length === 10)
  const photos = studio + '/entities/character/object-browser-character/images'
  await request(photos + '/' + (await request(photos)).items[0].id, 'PATCH', { file_id: 'costume-image' })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + safeId + '&step=configure')
  await button('查看场次 · 丁组').click()
  await references.getByRole('article', { name: '甲成员07 · 待确认' }).getByText('待核对身份').waitFor()
  await references.getByRole('button', { name: '筛选' }).click()
  await page.getByLabel('全部图片状态').click()
  await page.getByText('参考不可用', { exact: true }).last().click()
  await closeFilter()
  const expired = references.getByRole('article', { name: '游客 · 待确认' })
  await expired.getByText('参考图失效').waitFor()
  assert.equal(await expired.getByRole('checkbox').count(), 0)
  assert.equal(await expired.getByRole('img', { name: '游客的参考图' }).count(), 0)
  assert.equal(await references.getByRole('article').count(), 1)
  await reviewReferences(page)
  const local = page.getByRole('region', { name: '本场对象', exact: true })
  const counts = text => local.getByText(text, { exact: true }).waitFor()
  await button('批量确认').click()
  await counts('已选 8')
  assert.ok(await check('选择甲成员06').isChecked())
  await check('选择甲成员07').uncheck()
  await check('选择花瓶').uncheck()
  await counts('已选 6')
  await local.getByLabel('全部类型').click()
  await page.getByText('道具', { exact: true }).last().click()
  await counts('5 个对象')
  await button('筛选外 2').click()
  await local.getByRole('button', { name: '下一页' }).click()
  await check('选择游客').uncheck()
  await button('返回原列表').click()
  await button('筛选外 1').waitFor()
  await check('全选匹配项').check()
  await check('全选匹配项').uncheck()
  await counts('已选 1')
  await check('全选匹配项').check()
  await counts('已选 6')
  await button('确认（6）').click()
  await objectMenu(page).waitFor()
  const partial = (await readSafe()).contexts.d.objects
  assert.deepEqual(partial.map(item => item.name), ['甲成员06', '花瓶', '铜灯', '茶杯', '砚台', '木盒'])
  assert.equal(partial[0].story_id, known.items[0].candidate.id)
  assert.deepEqual((await request(safeReview)).items.filter(item => !item.adopted).map(item => item.candidate.name), ['甲成员07', '游客'])
  await page.reload()
  await button('全场对象管理').click()
  await button('批量确认（2）').click()
  await check('全选').uncheck()
  assert.ok(await button('确认（0）').isDisabled())
  await selectObjectGroup(page, '游客')
  const visitor = page.getByRole('region', { name: '对象详情' })
  await visitor.getByRole('checkbox').check()
  await button('确认（1）').waitFor()
  await button('取消').click()
  await button('返回').click()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '游客')
  assert.equal(await visitor.getByRole('checkbox').count(), 0)
  await button('返回').click()
  await reviewReferences(page)
  await button('定位待核对对象').click()
  await button('在全场核对甲成员07').click()
  await page.getByRole('region', { name: '对象详情' }).getByText('甲成员07 / 第 2 场 · 丁组').waitFor()
  await page.getByRole('region', { name: '对象详情' }).and(page.locator(':focus')).waitFor()
  await button('返回').click()
  await button('全场对象管理').and(page.locator(':focus')).waitFor()
  await reviewReferences(page)
  await button('定位待核对对象').click()
  await button('甲成员07独立为新分组').click()
  await button('定位待核对对象').click()
  await button('游客仅用文字').click()
  await until(safeReview, data => data.items.some(item => item.candidate.name === '游客' && !item.asset_id && !item.image_file_id))
  await button('批量确认').click()
  await button('确认（2）').click()
  await objectMenu(page).waitFor()
  const resolved = (await readSafe()).contexts.d.objects
  assert.deepEqual(resolved.slice(0, 6), partial)
  assert.notEqual(resolved[6].id, known.items[1].candidate.id)
  assert.equal(resolved[6].story_id, null)
  assert.equal(resolved[7].asset_id, null)
  assert.equal(resolved[7].image_file_id, null)
  assert.ok((await request(safeReview)).items.every(item => item.adopted))
  console.log('Chapter identity passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
