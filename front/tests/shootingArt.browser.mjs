import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const space = process.argv.includes('--space')
const camera = space || process.argv.includes('--camera')
const textOnly = process.argv.includes('--text-only')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-art-', port: space ? 36833 : camera ? 16836 : 16832, apiPort: space ? 37833 : camera ? 17836 : 17832,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '厂房', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [
    { id: 'day', location: '工厂', items: [{ id: 'morning', kind: 'action', text: '白天，机器停转。' }] },
    { id: 'night', location: '工厂', items: [{ id: 'rain', kind: 'action', text: '雨夜，钥匙落地。', attributes: { objects: '钥匙' } }] },
  ]
  if (camera) scenes[1].items.push({ id: 'line', kind: 'dialogue', text: '别捡。' })
  const chapter = await send(path, { structured_script: { scenes } }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  const assets = studio + '/entities/scene'
  for (const [key, name, spatial_layout] of [['chosen', '老厂区', '东门接后廊'], ['other', '工厂', '南门是死路']]) {
    await send(assets, { id: key, project_id: 'canvas-project', name, spatial_layout })
  }
  const resources = () => Promise.all(['scene', 'prop', 'costume'].map(kind =>
    send(studio + '/entities/' + kind + '?project_id=canvas-project')))
  const before = await resources()
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await page.getByRole('textbox', { name: '美术要求', exact: true }).fill('旧工业风')
  const ratio = page.getByLabel('画幅比例', { exact: true })
  if (camera) {
    await ratio.fill('2.39:1')
    await page.getByLabel('摄影要求', { exact: true }).fill('焦距 35 mm，色温 4300 K')
    await page.getByLabel('声音要求', { exact: true }).fill('保留滴水声')
  }
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('只交代停产，不露窗外')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  await click('编辑美术与环境')
  const place = page.getByRole('combobox', { name: '项目场所' })
  const text = page.getByRole('textbox', { name: '本场美术决定' })
  await place.selectOption(space ? 'other' : 'chosen')
  await text.fill('白天，灰墙下堆放旧木箱。')
  await click('采用美术决定')
  await page.locator('p').filter({ hasText: '白天，灰墙下堆放旧木箱。' }).waitFor({ timeout: 4000 })
  const day = (await send(detail)).direction.art.day
  assert.equal(day.place_id, space ? 'other' : 'chosen')
  assert.equal(day.text, '白天，灰墙下堆放旧木箱。')
  assert.deepEqual(await resources(), before)
  assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
  for (const [name, description] of [['铜钥匙', '磨损的黄铜'], ['废案', '粉色塑料']]) {
    await click('钥匙 · 新建形象')
    await page.getByLabel('形象名称').fill(name)
    await page.getByLabel('共同描述').fill(description)
    await click('保存形象')
    await page.getByRole('button', { name: '钥匙 · 编辑' + name }).waitFor({ timeout: 5000 })
  }
  await click('第 2 场 · 钥匙用途')
  await page.getByLabel('本场默认形象').selectOption({ label: '铜钥匙' })
  await page.getByRole('checkbox', { name: '道具', exact: true }).check()
  let reference
  if (!textOnly) {
    const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
    const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', file: { name: 'key.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    } })
    reference = (await uploaded.json()).data.id
    await page.getByLabel('参考用途与待核实项').fill('仅供制作者核对刻痕')
    await click('选择项目参考图')
    await click('选用 key')
  }
  const savePurpose = page.waitForResponse(r => r.url() === detail.replace(api, origin) && r.request().method() === 'PUT')
  await click('保存用途')
  assert.ok((await savePurpose).ok())
  await click('编辑美术与环境')
  assert.equal(await place.inputValue(), space ? 'other' : 'chosen')
  await page.getByRole('combobox', { name: '美术场次' }).selectOption('night')
  assert.equal(await place.inputValue(), '')
  if (!textOnly) await place.selectOption('chosen')
  await page.getByRole('button', { name: '授权生成本场美术' }).waitFor({ timeout: 4000 })
  const suggestion = textOnly ? '' : '让铜钥匙留下绿色铜锈'
  const advice = page.getByRole('region', { name: '美术与环境' }).getByLabel('本次生成建议', { exact: true })
  if (suggestion) await advice.fill(suggestion, { timeout: 3000 })
  const task = page.waitForResponse(r => r.url().endsWith('/direction-tasks'), { timeout: 10000 })
  await click('授权生成本场美术')
  const receipt = await task
  assert.ok(receipt.ok(), await receipt.text())
  const taskId = (await receipt.json()).data.task_id
  await page.getByText('美术候选待核对', { exact: true }).waitFor({ timeout: 10000 })
  const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
  const used = result.usage.plan
  assert.equal(used.requests, 2)
  assert.equal(used.tools, 1)
  assert.deepEqual((await send(detail)).direction.art, { day })
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  if (reference) {
    assert.equal((await send(detail)).object_designs[0].reference_file_id, reference)
    assert.ok(!JSON.stringify(calls).includes(reference))
    assert.doesNotMatch(JSON.stringify(calls), /仅供制作者核对刻痕/)
  }
  assert.match(calls[0][0], /光源位置/)
  assert.doesNotMatch(JSON.stringify(calls), /旧木箱|机器停转|南门是死路|黑场。/)
  const scope = JSON.parse(calls[1].at(-1))
  assert.equal(scope.suggestion ?? '', suggestion)
  assert.equal(scope.requirements.art_requirements, '旧工业风')
  assert.equal(scope.statement, '只交代停产，不露窗外')
  assert.deepEqual(scope.scenes.map(row => row.id), ['night'])
  assert.deepEqual(scope.art.looks.map(row => row.description), ['磨损的黄铜'])
  assert.doesNotMatch(JSON.stringify(calls), /粉色塑料/)
  if (textOnly) {
    assert.equal(scope.art.place, null)
    assert.doesNotMatch(JSON.stringify(calls), /东门接后廊/)
  } else {
    assert.equal(scope.art.place.id, 'chosen')
    assert.match(scope.art.place.description, /东门接后廊/)
  }
  assert.deepEqual(scope.art.objects.map(row => row.name), ['工厂', '钥匙'])
  assert.deepEqual(scope.art.designs[0].purposes, ['prop'])
  let night = await text.inputValue()
  assert.match(night, /待核实/)
  const placeId = textOnly ? '' : 'chosen'
  const beforeChoice = await send(detail)
  const requestBody = receipt.request().postDataJSON()
  for (const patch of [{ target: 'rain' }, { art_place: 'missing' }]) {
    const data = { ...requestBody, request_id: crypto.randomUUID(), ...patch }
    assert.equal((await page.request.post(detail + '/direction-tasks', { data })).status(), 422)
  }
  const changedPlace = { place_id: 'other', text: night }
  const data = { edit_token: requestBody.edit_token, name: plan.name, revision: beforeChoice.revision,
    basis_version: beforeChoice.basis_version, direction_task_id: taskId,
    direction: { ...beforeChoice.direction, art: { day, night: changedPlace } } }
  assert.equal((await page.request.put(detail, { data })).status(), 409)
  assert.deepEqual(await send(detail), beforeChoice)
  const put = page.waitForRequest(r => r.url().endsWith(plan.id) && r.method() === 'PUT')
  await click('采用美术决定')
  const body = (await put).postDataJSON()
  assert.equal(body.direction_task_id, taskId)
  await page.locator('p').filter({ hasText: night }).waitFor({ timeout: 5000 })
  const adopted = await send(detail)
  assert.deepEqual(adopted.direction.art, { day, night: { place_id: placeId, text: night } })
  const invalid = { ...body, revision: adopted.revision, direction_task_id: undefined }
  for (const art of [{ rain: day }, { night: { place_id: 'missing', text: night } }, { day: { text: ' ' } }]) {
    const data = { ...invalid, direction: { ...body.direction, art } }
    assert.equal((await page.request.put(detail, { data })).status(), 422)
  }
  assert.deepEqual(await send(detail), adopted)
  await click('编辑美术与环境')
  await page.getByRole('combobox', { name: '美术场次' }).selectOption('night')
  assert.equal(await place.inputValue(), placeId)
  night += '雨夜临时加挂防水布。'
  await text.fill(night)
  await click('采用美术决定')
  await page.locator('p').filter({ hasText: night }).waitFor({ timeout: 5000 })
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  await page.locator('p').filter({ hasText: night }).waitFor({ timeout: 5000 })
  let final = await send(detail)
  assert.deepEqual(final.direction.art, { day, night: { place_id: placeId, text: night } })
  assert.deepEqual(final.object_designs[0].purposes, ['prop'])
  assert.deepEqual(await resources(), before)
  assert.doesNotMatch(JSON.stringify(final), /绿色铜锈/)
  await click('编辑导演决定')
  await page.getByRole('combobox', { name: '决定范围' }).selectOption('night')
  const director = page.getByRole('region', { name: '导演决定' })
  assert.equal(await director.getByLabel('本次生成建议', { exact: true }).inputValue(), '')
  assert.doesNotMatch(await director.innerText(), /绿色铜锈/)
  const end = await send(controls)
  assert.deepEqual(end.media_calls, [])
  assert.equal(end.direction_calls.length, 2)
  console.log(id, plan.id, taskId, final.revision, used, final.direction.art)
  const layout = { targets: ['day', 'night'], layout: '车间东门接走廊，近处机床挡住远端壁灯', passage: '演员从机床左侧穿过东门',
    visibility: '走廊在画外', audibility: '走廊可听见车间铃声', unverified: '图外北门待查', conflict: false }
  if (space) {
    await click('第 1 场 · 工厂用途')
    await page.getByLabel('参考用途与待核实项').fill('核对站位，不推断北门')
    await page.getByRole('checkbox', { name: '场所', exact: true }).check()
    await click('选择项目参考图')
    await click('选用 key')
    const attached = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('保存用途')
    const attach = await attached
    assert.ok(attach.ok(), await attach.text())
    final = await send(detail)
    const imageRequest = attach.request().postDataJSON()
    const missing = { ...imageRequest, revision: final.revision, object_design: { ...imageRequest.object_design, reference_file_id: 'missing' } }
    assert.equal((await page.request.put(detail, { data: missing })).status(), 409)
    await click('整理拍摄空间')
    const panel = page.getByRole('region', { name: '共享拍摄空间' })
    await panel.getByAltText('本场设计参考图').waitFor({ timeout: 5000 })
    assert.match(await panel.innerText(), /系统未识图/)
    await panel.getByRole('checkbox', { name: /第 2 场/ }).check()
    for (const [index, label] of ['已知布局与站位', '人物通行', '机位可见与画外', '邻区可听', '待核实区域'].entries()) {
      await panel.getByLabel(label).fill(Object.values(layout)[index + 1])
    }
    assert.deepEqual(await send(detail), final)
    const accepted = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用共享空间')
    const saved = await accepted
    assert.ok(saved.ok(), await saved.text())
    final = await send(detail)
    assert.deepEqual(final.direction.spaces, [layout])
    for (const targets of [['rain'], ['day', 'day'], []]) {
      const data = { ...saved.request().postDataJSON(), revision: final.revision, direction: { ...final.direction, spaces: [{ ...layout, targets }] } }
      assert.equal((await page.request.put(detail, { data })).status(), 422)
    }
    await page.reload()
    await click(plan.name)
    await panel.getByText(layout.visibility, { exact: true }).first().waitFor()
    assert.deepEqual(await resources(), before)
    await click('核对共享空间')
    await panel.getByLabel('人物通行').fill('备选穿墙')
  }
  if (camera) {
    await click('编辑摄影方向')
    await page.getByLabel('摄影场次').selectOption('night')
    const edit = page.getByLabel('本场摄影方向', { exact: true })
    const generateCamera = async (button, expectedRatio) => {
      const response = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
      await click(button)
      const receipt = await response
      assert.ok(receipt.ok(), await receipt.text())
      const taskId = (await receipt.json()).data.task_id
      await page.getByText('摄影候选待核对', { exact: true }).waitFor()
      const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
      const usage = result.usage.plan
      assert.equal(usage.requests, expectedRatio === '2.39:1' ? 4 : 6)
      assert.equal(usage.tools, usage.requests / 2)
      const calls = (await send(controls)).direction_calls.slice(-2)
      assert.doesNotMatch(JSON.stringify(calls), /旧木箱|机器停转|粉色塑料|保留滴水声|黑场。|reference_file|file_id/)
      if (reference) assert.ok(!JSON.stringify(calls).includes(reference))
      assert.doesNotMatch(JSON.stringify(calls), /仅供制作者核对刻痕|绿色铜锈/)
      const scope = JSON.parse(calls[1].at(-1))
      assert.equal(scope.requirements.video_ratio, expectedRatio)
      assert.equal(scope.requirements.cinematography_requirements, '焦距 35 mm，色温 4300 K')
      assert.equal(scope.statement, '只交代停产，不露窗外')
      assert.equal(scope.camera.environment, night)
      if (space) {
        const { targets, conflict, ...known } = layout
        assert.deepEqual(scope.camera.space, known)
        assert.doesNotMatch(JSON.stringify(calls), /备选穿墙/)
      }
      assert.deepEqual(scope.camera.looks.map(row => row.description), ['磨损的黄铜'])
      assert.deepEqual(scope.camera.objects.map(row => row.name), ['工厂', '钥匙'])
      assert.deepEqual(scope.scenes[0].items.map(row => row.text), ['雨夜，钥匙落地。', '别捡。'])
      const text = await edit.inputValue()
      assert.match(text, /焦距 35 mm，色温 4300 K/)
      assert.match(text, expectedRatio === '9:16' ? /钥匙居下/ : /钥匙居右/)
      assert.match(text, /中景.*透视.*转焦.*高光.*路径待核/)
      console.log(taskId, usage, text)
      return { taskId, text, request: receipt.request().postDataJSON() }
    }
    const first = await generateCamera('授权生成本场摄影', '2.39:1')
    assert.deepEqual(await send(detail), final)
    for (const patch of [{ target: 'rain' }, { art_place: '' }, { redo: true }]) {
      const data = { ...first.request, request_id: crypto.randomUUID(), ...patch }
      assert.equal((await page.request.post(detail + '/direction-tasks', { data })).status(), patch.redo ? 409 : 422)
    }
    const adoptCamera = async (taskId, value) => {
      const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('采用摄影方向')
      const receipt = await put
      assert.ok(receipt.ok(), await receipt.text())
      assert.equal(receipt.request().postDataJSON().direction_task_id, taskId)
      await page.locator('p').filter({ hasText: value.split('\n')[0] }).waitFor()
    }
    await adoptCamera(first.taskId, first.text)
    const check = async (value, basis, current) => {
      const saved = await send(detail)
      assert.deepEqual(saved.direction, { ...final.direction, camera: { night: { text: value, video_ratio: basis } } })
      assert.deepEqual(saved.requirements, { ...final.requirements, video_ratio: current })
      assert.deepEqual(saved.structured_script, final.structured_script)
      assert.deepEqual(saved.object_designs, final.object_designs)
      return saved
    }
    const initial = await check(first.text, '2.39:1', '2.39:1')
    for (const camera of [{ rain: initial.direction.camera.night }, { night: { text: ' ', video_ratio: '2.39:1' } },
      { night: { text: first.text, video_ratio: '1:1' } }]) {
      const data = { ...invalid, revision: initial.revision, edit_token: first.request.edit_token, direction: { ...initial.direction, camera } }
      assert.equal((await page.request.put(detail, { data })).status(), 422)
    }
    const warning = page.getByText('画幅已变，请复查构图、人物位置和画面覆盖')
    const changeRatio = async value => {
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await ratio.fill(value)
      assert.ok((await saved).ok())
      await warning.waitFor({ state: value === '2.39:1' ? 'hidden' : 'visible' })
      await check(first.text, '2.39:1', value)
    }
    await changeRatio('9:16')
    await changeRatio('2.39:1')
    await changeRatio('9:16')
    await click('编辑摄影方向')
    await page.getByLabel('摄影场次').selectOption('night')
    const redo = await generateCamera('授权重做本场摄影', '9:16')
    await check(first.text, '2.39:1', '9:16')
    await adoptCamera(redo.taskId, redo.text)
    await warning.waitFor({ state: 'hidden' })
    await page.reload()
    await click(plan.name)
    await page.locator('p').filter({ hasText: redo.text.split('\n')[0] }).waitFor()
    const reopened = await check(redo.text, '9:16', '9:16')
    assert.equal(await warning.count(), 0)
    assert.deepEqual((await send(controls)).media_calls, [])
    assert.equal((await send(controls)).direction_calls.length, 6)
    console.log('camera', id, plan.id, reopened.revision)
    if (space) {
      await click('核对共享空间')
      await page.getByLabel('关键布局待核对，暂不供摄影使用').check()
      const changed = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('保存待核对布局')
      assert.ok((await changed).ok())
      await page.getByText(/布局待核对，暂不供摄影使用 ·/).waitFor()
      await click('编辑摄影方向')
      await page.getByLabel('摄影场次').selectOption('night')
      const task = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
      await click('授权重做本场摄影')
      const taskId = (await (await task).json()).data.task_id
      await page.getByText('摄影候选待核对', { exact: true }).waitFor()
      const receipt = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
      const controlsAfter = await send(controls)
      assert.equal(receipt.usage.plan.requests, 8)
      assert.equal(controlsAfter.direction_calls.length, 8)
      assert.deepEqual(controlsAfter.media_calls, [])
      assert.doesNotMatch(JSON.stringify(controlsAfter.direction_calls.slice(-2)), /走廊|机床|备选穿墙|图外北门/)
      assert.deepEqual((await send(detail)).direction.spaces, [{ ...layout, conflict: true }])
      console.log('conflict', taskId, receipt.usage.plan)
    }
  }
} finally { await cleanup() }
