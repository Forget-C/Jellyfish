import { reopenJourney } from './personJourneyReopen.mjs'
// 52 从未保存角色的归档候选连续制作工装、补图、换角重制及局改。
import { editLook, selectImage } from './lookConfirmations.mjs'
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t52-', port: 25522, apiPort: 25523,
  env: { LOOK_ANGLE_FIXTURE: '1', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  let page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const entities = studio + '/entities/'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const { submit } = appearanceSelection({ page, api, studio, send, button })
  const list = async kind => (await send(entities + kind + '?project_id=' + project.id)).items
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('新建制作角色').first().click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
  }
  const trial = async () => {
    await open()
    await field('名称').fill('林渡')
    await field('角色设定').fill('身份秘密。外貌：短发。服装：黑衣。')
    await button('默认演员 · 未选角').click()
    await button('智能创建演员').click()
    assert.equal(await field('外貌要求').inputValue(), '短发')
  }
  page.on('request', request => {
    if (request.url().endsWith('/appearance-candidates') && request.method() === 'POST') {
      recordEvidence({ candidateInput: request.postDataJSON() })
    }
  })
  await trial()
  await field('本次建议').fill('临时试银发')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 96 } })
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'trial.png', mimeType: 'image/png', buffer }, project_id: project.id,
  } })
  const reference = (await uploaded.json()).data.id
  await button('添加参考图').click()
  await page.locator('.file-library-image-picker button:has(img[src*="' + reference + '"])').click()
  await field('外貌要求').fill('短发，眉尾有痣')
  const preview = await field('最终提示词').inputValue()
  assert.equal(preview, defaultPrompt('短发，眉尾有痣') + '\n本次建议：临时试银发\n参考图 1：外貌')
  const [first] = await submit('短发，眉尾有痣', [])
  await button('继续调整').click()
  assert.equal(await button('移除参考图 1').count(), 0)
  await field('外貌要求').fill('长发')
  await button('增加一张').click()
  for (const [index, angle] of ['正面', '侧面'].entries()) {
    await page.getByRole('combobox', { name: '视角 ' + (index + 1) }).click()
    await page.locator('.ant-select-item-option:visible').getByText(angle, { exact: true }).click()
  }
  const prompts = [preview, ...['正面', '侧面'].map(angle => defaultPrompt('长发') + '\n视角：' + angle)]
  assert.deepEqual(await field('最终提示词').evaluateAll(nodes => nodes.map(node => node.value)), prompts.slice(1))
  const [second, spare] = await submit('长发', [])
  for (const [index, item] of [first, second, spare].entries()) {
    const result = await send(api + '/api/v1/film/tasks/' + item.task + '/result')
    const basis = result.metadata.appearance_candidate
    assert.equal(basis.execution_prompt, prompts[index])
    assert.deepEqual([basis.model_name, basis.target_ratio, basis.count], ['gpt-image-1', '1:1', 1])
    assert.deepEqual(basis.references, index ? [] : [{ file_id: reference, purpose: 'appearance' }])
    recordEvidence({ basis, outputs: result.outputs })
  }
  assert.deepEqual(await list('actor'), [])
  assert.deepEqual(await list('character'), [])
  const tasks = api + '/api/v1/film/tasks'
  const rows = (await send(tasks + '?project_id=' + project.id)).items
  assert.equal(rows.length, 3)
  for (const row of rows) assert.deepEqual([row.target_type, row.target_id], ['appearance_candidate', project.id])
  if (process.env.S05A3_LAYOUTS === 'candidateRecovery') {
    await page.context().close()
    const { candidateRecoveryLayouts } = await import('./candidateRecoveryLayouts.mjs')
    await candidateRecoveryLayouts({ device, origin, controls, tasks, project, first, second, spare, track, send, list })
  }
  const recover = async () => {
    await page.context().close()
    page = await device({ viewport: { width: 1440, height: 900 } })
    track(page)
    await trial()
    await button('找回已提交的候选').click()
    await page.getByRole('button').filter({ hasText: first.task }).click()
    await page.getByText('任务编号 · ' + first.task).waitFor({ timeout: 5000 })
    await page.getByRole('status').filter({ hasText: first.task }).getByRole('img', { name: '外貌候选' }).waitFor({ timeout: 5000 })
    assert.equal(await field('外貌要求').inputValue(), '短发，眉尾有痣')
    await button('第 2 批 · 2 项任务').waitFor({ timeout: 5000 })
    return appearanceSelection({ page, api, studio, send, button })
  }
  const { choose, status } = await recover()
  const comparisonSide = side => page.getByRole('group', { name: side, exact: true })
  const checkPhoto = async (side, id) => {
    const image = comparisonSide(side).getByRole('img', { name: '对比照片', exact: true })
    assert.ok((await image.getAttribute('src', { timeout: 4000 })).includes(id))
  }
  const zoom = async (side, id) => {
    const enlarge = comparisonSide(side).getByRole('button', { name: '放大', exact: true })
    await enlarge.press('Enter')
    const image = page.locator('.ant-image-preview-img')
    await image.waitFor({ timeout: 4000 })
    assert.ok((await image.getAttribute('src')).includes(id))
    await page.keyboard.press('Escape')
    await image.waitFor({ state: 'hidden', timeout: 4000 })
  }
  const place = (item, side) => status(item.task).getByRole('button', { name: '放到' + side }).click()
  await place(first, '左侧')
  await button('第 2 批 · 2 项任务').click()
  await place(spare, '右侧')
  await zoom('左侧', first.file)
  await zoom('右侧', spare.file)
  await place(second, '左侧')
  await checkPhoto('左侧', second.file)
  await checkPhoto('右侧', spare.file)
  await button('第 1 批 · 1 张').click()
  await place(first, '右侧')
  await checkPhoto('左侧', second.file)
  await checkPhoto('右侧', first.file)
  await choose(1, first)
  await page.getByRole('combobox', { name: '档案照视角' }).click()
  await page.locator('.ant-select-item-option:visible').getByText('正面', { exact: true }).click()
  await button('生成与选择').click()
  await choose(2, second)
  await status(second.task).getByRole('button', { name: '设为主图' }).click()
  await status(second.task).getByRole('button', { name: '设为视角默认图' }).click()
  assert.equal(await field('外貌补充信息（可选）').inputValue(), '')
  await field('演员姓名').fill('江涛')
  assert.equal(await page.getByRole('checkbox', { name: '将新演员设为待选人选' }).isChecked(), false)
  await page.getByRole('checkbox', { name: '将新演员设为待选人选' }).check()
  const pending = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await button('创建并待选').click()
  const response = await pending
  assert.equal(response.status(), 201, await response.text())
  await button('默认演员 · 江涛').waitFor({ timeout: 5000 })
  const actors = await list('actor')
  assert.equal(actors.length, 1)
  const [actor] = actors
  assert.equal(actor.name, '江涛')
  const path = entities + 'actor/' + actor.id
  assert.equal((await send(path)).supplementary_info || '', '')
  const members = (await send(path + '/images')).items
  assert.equal(members.length, 2)
  const selected = members.find(row => row.file_id === first.file)
  const main = members.find(row => row.file_id === second.file)
  for (const [member, task, primary] of [[selected, first.task, false], [main, second.task, true]]) {
    assert.deepEqual([member.view_angle, member.is_primary, member.is_view_default], ['FRONT', primary, primary])
    assert.equal((await send(tasks + '/asset-images/actor/' + actor.id + '/' + member.id + '/parameters')).task_id, task)
  }
  assert.deepEqual((await send(path + '/removal')).roles, [])
  assert.deepEqual(await list('character'), [])
  const saved = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await button('创建并选用').click()
  const creation = await saved
  assert.equal(creation.status(), 201, await creation.text())
  const role = entities + 'character/' + creation.request().postDataJSON().id
  assert.equal((await send(role)).default_actor_id, actor.id)
  assert.deepEqual((await send(path + '/removal')).roles, ['林渡'])
  assert.deepEqual((await send(studio + '/files/' + spare.file)).asset_locations, [])
  const { media_calls } = await send(controls)
  assert.deepEqual(media_calls.map(call => call.body.prompt).sort(), [...prompts].sort())
  for (const { body } of media_calls) {
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.n, 1)
    assert.equal(body.response_format, body.prompt === preview ? undefined : 'url')
    if (body.prompt === preview) {
      assert.equal(body.images.length, 1)
      assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), buffer)
    } else assert.equal(body.images, undefined)
  }
  recordEvidence({ project, first, second, spare, selected, main, media_calls })
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const create = (kind, name) => send(entities + kind, { id: crypto.randomUUID(), name, project_id: project.id })
  const photo = async (kind, resource, color) => {
    const file = await picture(resource.name, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    return send(entities + kind + '/' + resource.id + '/images', { file_id, view_angle: 'FRONT' })
  }
  const coat = await photo('costume', await create('costume', '夹克'), 'pink')
  const glasses = await photo('prop', await create('prop', '眼镜'), 'lime')
  const bag = await create('prop', '背包')
  const unused = await photo('prop', bag, 'brown')
  await send(role, { references: [{ file_id: unused.file_id, role: 'prop', source_kind: 'prop',
    source_id: bag.id, source_image_id: unused.id, view_angle: 'FRONT' }], expected_references: [] }, 'PATCH')
  const replacement = await create('actor', '张晨')
  const next = await photo('actor', replacement, 'blue')
  const looks = role + '/looks'
  const enter = async name => {
    await page.goto('about:blank')
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
    if (name) await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
  }

  await enter()
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('工装')
  await button('保存并配置生成').click()
  await button('本次演员 · 江涛').waitFor()
  const add = async (kind, name) => {
    await button('添加参考图片').click()
    await page.getByRole('menuitem', { name: '选择参考' + kind }).click()
    await page.locator('.resource-reference-toolbar').getByText('项目资源', { exact: true }).click()
    await button('选择参考资源 ' + name).click()
  }
  await add('主体', '江涛')
  const defaultPhoto = button('正面 #' + main.id)
  assert.equal(await defaultPhoto.getAttribute('aria-pressed'), 'true')
  await defaultPhoto.click()
  await page.getByRole('button', { name: new RegExp(' #' + selected.id + '$') }).click()
  await button('应用参考').click()
  for (const [kind, name] of [['服装', '夹克'], ['道具', '眼镜']]) {
    await add(kind, name)
    await button('应用参考').click()
  }
  await page.getByLabel('本次附加要求').fill('巡夜银扣')

  const download = async file => {
    const response = await page.request.get(studio + '/files/' + file + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  const generate = async (name, person, angle, refs, number, original) => {
    await button('预览提示词').click()
    const prompt = await page.getByLabel('最终提示词').inputValue()
    const accepted = page.waitForResponse(r => r.url().startsWith(origin + new URL(looks).pathname + '/') && r.url().endsWith('/tasks'))
    await button('生成').last().click()
    const response = await accepted
    assert.ok(response.ok(), await response.text())
    const input = response.request().postDataJSON()
    const { task_id } = (await response.json()).data
    recordEvidence({ task_id, input, prompt })
    assert.equal(input.actual_actor_id, person.id)
    assert.equal(input.view_angle, angle)
    assert.equal(input.model_id, 'story-image-model')
    assert.deepEqual(input.references.map(ref => [ref.file_id, ref.role]), refs)
    if (original) assert.equal(input.look_image_id, original.id)
    const current = async () => (await send(looks + '?include_pending=true')).find(row => row.name === name)
    let look, job
    for (let i = 0; i < 120; i++) {
      look = await current()
      job = look.tasks.find(item => item.task_id === task_id)
      if (job?.delivery_status === 'published') break
      await page.waitForTimeout(250)
    }
    assert.equal(job.status, 'succeeded')
    assert.equal(job.delivery_status, 'published')
    const result = await send(tasks + '/' + task_id + '/result')
    const basis = result.look_basis
    const member = look.images.find(row => row.file_id === result.outputs[0].file_id)
    assert.ok(member, JSON.stringify({ task_id, job, images: look.images }))
    const { media_calls } = await send(controls)
    const { body } = media_calls.at(-1)
    recordEvidence({ task_id, job, member, result, body })
    assert.equal(media_calls.length, number)
    assert.equal(member.actual_actor.id, person.id)
    assert.equal(member.file_id, job.generation.file_id)
    assert.equal(member.view_angle, angle)
    assert.equal(basis.action, ['create', 'append', 'edit', 'remake', 'trial'][number - 4])
    assert.equal(job.archived_file_id, member.file_id)
    assert.deepEqual(basis.references.map(ref => [ref.file_id, ref.role]), refs)
    if (number === 4 || number === 7) {
      for (const phrase of ['巡夜银扣', '图 1：身份参考', '图 2：服装参考', '图 3：道具参考']) assert.ok(prompt.includes(phrase))
    }
    assert.equal(basis.look_id, look.id)
    assert.equal(basis.actual_actor.id, person.id)
    assert.equal(basis.execution_prompt, prompt)
    assert.equal(basis.model_name, 'gpt-image-1')
    assert.equal(basis.count, 1)
    assert.deepEqual(basis.reference_file_ids, refs.map(([file]) => file))
    assert.equal(body.prompt, prompt)
    assert.equal(body.model, basis.model_name)
    assert.equal(body.n, basis.count)
    assert.equal(body.images.length, refs.length)
    for (const [index, [file]] of refs.entries()) {
      assert.deepEqual(Buffer.from(body.images[index].image_url.split(',')[1], 'base64'), await download(file))
    }
    assert.equal((await download(member.file_id)).readUInt32BE(16), 80 + number)
    return member
  }

  const front = await generate('工装', actor, 'FRONT', [[first.file, 'identity'], [coat.file_id, 'costume'], [glasses.file_id, 'prop']], 4)

  await page.context().close()
  page = await device({ viewport: { width: 1440, height: 900 } })
  track(page)
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const row = page.locator('[data-row-key="' + spare.task + '"]')
  await row.getByRole('button', { name: '查看', exact: true }).click()
  const historyCandidate = page.getByRole('status').filter({ hasText: spare.task })
  await historyCandidate.getByText('已归档，待采用').waitFor()
  assert.ok((await historyCandidate.getByRole('img', { name: '外貌候选' }).getAttribute('src')).includes(spare.file))
  await enter('工装')
  await page.locator('img[src*="' + front.file_id + '"]').first().waitFor()
  const [savedLook] = await send(looks)
  assert.deepEqual(savedLook.images.map(item => [item.file_id, item.actual_actor.id]), [[front.file_id, actor.id]])
  const detail = await send(studio + '/files/' + front.file_id)
  assert.deepEqual(detail.asset_locations.map(item => [item.asset_name, item.look_id, item.look_image_id]), [['林渡', savedLook.id, front.id]])
  assert.equal((await send(controls)).media_calls.length, 4)
  assert.deepEqual((await send(controls)).calls, [])
  recordEvidence({ savedLook, locations: detail.asset_locations, spare })
  await page.reload()
  await button('林渡').click()
  await button('默认演员 · 江涛').waitFor()
  assert.equal(await field('角色设定').inputValue(), '身份秘密。外貌：短发。服装：黑衣。')
  await button('默认演员 · 江涛').click()
  await page.getByRole('radio', { name: '张晨', exact: true }).check()
  await page.getByText('从「江涛」换为「张晨」。保留演员档案、角色设定、长期参考和已有定妆照。', { exact: true }).waitFor()
  const previous = page.waitForRequest(r => r.url().endsWith('/default-actor') && r.method() === 'PUT')
  await button('保存选角').click()
  const previousChoice = (await previous).postDataJSON()
  assert.ok(previousChoice.request_id)
  await button('默认演员 · 张晨').waitFor()
  assert.deepEqual(await send(looks), [savedLook])
  assert.equal((await send(role)).references[0].file_id, unused.file_id)
  await enter('工装')
  await button('生成定妆照').click()
  await button('本次演员 · 江涛').waitFor()
  await page.getByText('沿用整套演员 · 当前选角为张晨', { exact: true }).waitFor()
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面', { exact: true }).click()
  await angles.getByText('正面', { exact: true }).click()
  const source = await generate('工装', actor, 'LEFT', [[main.file_id, 'identity']], 5)
  assert.equal(source.is_primary, false)

  await enter('工装')
  const group = page.getByRole('group').filter({ has: page.locator('img[src*="' + source.file_id + '"]') })
  await group.getByRole('button', { name: '局部修改', exact: true }).click()
  await page.getByLabel('修改要求').fill('右肩加银扣')
  await page.getByLabel('保持内容').fill('保留袖口')
  const result = await generate('工装', actor, 'LEFT', [[source.file_id, 'design']], 6, source)
  assert.notEqual(result.id, source.id)

  await enter('工装')
  await page.getByRole('group', { name: /^正面/ }).getByRole('button', { name: '按新人重制' }).click()
  const remake = '工装 · 张晨'
  assert.equal(await page.getByLabel('新套名称').inputValue(), remake)
  await button('保存并配置生成').click()
  await button('移除参考：张晨').waitFor()
  for (const [kind, name] of [['服装', '夹克'], ['道具', '眼镜']]) {
    await add(kind, name)
    await button('应用参考').click()
  }
  await page.getByLabel('本次附加要求').fill('巡夜银扣')
  const fresh = await generate(remake, replacement, 'FRONT', [
    [next.file_id, 'identity'], [coat.file_id, 'costume'], [glasses.file_id, 'prop'],
  ], 7)
  await enter('工装')
  await page.getByRole('group', { name: /^正面/ }).getByRole('button', { name: '按新人重制' }).click()
  await button('在原套试做').click()
  await page.locator('.ant-space').filter({ has: page.locator('img[src*="' + front.file_id + '"]') })
    .filter({ has: page.getByRole('checkbox', { name: /江涛.*仅作造型参考/ }) }).last()
    .getByRole('checkbox', { name: /江涛.*仅作造型参考/ }).check()
  const attempted = await generate('工装', replacement, 'FRONT', [[next.file_id, 'identity'], [front.file_id, 'design']], 8)

  const before = await send(looks)
  const work = before.find(look => look.name === '工装')
  const updated = before.find(look => look.name === remake)
  assert.equal(work.images.length, 4)
  assert.equal(work.images.find(row => row.id === attempted.id).actual_actor.id, replacement.id)
  assert.deepEqual((await send(path + '/removal')).roles, [])
  assert.deepEqual((await send(entities + 'actor/' + replacement.id + '/removal')).roles, ['林渡'])
  for (const look of before) {
    for (const image of look.images) {
      const file = await send(studio + '/files/' + image.file_id)
      assert.ok(file.asset_locations.some(row => row.look_id === look.id && row.look_image_id === image.id))
    }
  }
  for (const original of [front, source, result]) {
    const image = work.images.find(row => row.id === original.id)
    assert.equal(image.file_id, original.file_id)
    assert.equal(image.actual_actor.id, actor.id)
  }
  assert.equal(updated.images[0].actual_actor.id, replacement.id)
  assert.equal(work.images.find(image => image.is_primary).id, front.id)
  assert.equal(updated.derived_from.look_id, work.id)
  assert.deepEqual(updated.images.map(image => image.file_id), [fresh.file_id])
  await page.reload()
  await button('林渡').click()
  await button('双图比较').click()
  const compare = async (side, image) => {
    await page.getByRole('combobox', { name: side, exact: true }).selectOption(image.id)
    const img = page.getByRole('img', { name: side, exact: true })
    await img.evaluate(node => node.decode())
    assert.ok((await img.getAttribute('src')).includes(image.file_id))
  }
  await compare('左侧', source)
  await compare('右侧', result)
  for (const side of ['左侧', '右侧']) {
    await page.getByRole('img', { name: side, exact: true }).click()
    await page.locator('.ant-image-preview-img').waitFor()
    await page.locator('[data-icon="zoom-in"]:visible').click()
    await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.ant-image-preview-img')).transform).a > 1)
    await page.keyboard.press('Escape')
    await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  }
  await compare('左侧', fresh)
  await compare('右侧', front)
  await button('退出比较').click()
  await enter(remake)
  assert.deepEqual(await send(looks), before)
  assert.equal((await send(role)).default_actor_id, replacement.id)
  await reopenJourney({
    device, api, studio, role: await send(role), actors: [[actor, members]], looks: await send(looks + '?include_pending=true'),
    tasks: [[first.task, first.file], [second.task, second.file]],
  })
  recordEvidence({ work, updated })

  // 逐图核对历史文件、当前资料与原任务。打开详情再返回不能改变选套或生成新图。
  const history = await send(looks + '?include_pending=true')
  assert.equal(history.flatMap(look => look.images).length, 5)
  for (const look of history) {
    await enter(look.name)
    for (const image of look.images) {
      const job = look.tasks.find(row => row.generation?.file_id === image.file_id)
      assert.ok(job, image.file_id)
      const basis = (await send(tasks + '/' + job.task_id + '/result')).look_basis
      const card = page.getByRole('group').filter({ has: page.locator('img[src*="' + image.file_id + '"]') })
      await card.getByText('本图生成记录', { exact: true }).click()
      const record = page.getByRole('dialog', { name: '生成记录' })
      await record.getByText(job.task_id, { exact: true }).waitFor()
      await record.getByText(basis.execution_prompt, { exact: true }).waitFor()
      assert.equal(await record.locator('img[alt]:not([alt=""])').count(), basis.references.length)
      for (const ref of basis.references) {
        const thumbnail = record.locator('img[alt]:not([alt=""])[src*="' + ref.file_id + '"]')
        await thumbnail.evaluate(node => node.decode())
        await thumbnail.click({ force: true })
        await page.locator('.ant-image-preview-img[src*="' + ref.file_id + '"]').waitFor()
        await page.locator('.ant-image-preview-close').click()
        await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
        if (!ref.source_id) continue
        const current = await send(entities + ref.source_kind + '/' + ref.source_id)
        const resource = record.getByRole('button', { name: '查看资料 · ' + current.name, exact: true })
        if (current.thumbnail) await resource.locator('img').evaluate(node => node.decode())
        await resource.click()
        const detail = page.getByRole('dialog', { name: current.name, exact: true })
        assert.ok((await detail.getByRole('link', { name: '查看完整详情' }).getAttribute('href')).includes(ref.source_id))
        await detail.locator('img[src*="' + ref.file_id + '"]').first().evaluate(node => node.decode())
        await detail.getByRole('button', { name: '返回编辑' }).click()
        await detail.waitFor({ state: 'hidden' })
      }
      await record.getByRole('button', { name: '查看原任务' }).click()
      const task = page.getByRole('dialog', { name: '任务结果' })
      await task.getByText(basis.execution_prompt, { exact: true }).first().waitFor()
      await task.getByText(/图片模型 · gpt-image-1/).first().waitFor()
      for (const text of Object.values(basis.instructions)) {
        assert.ok(text)
        await task.getByText(text, { exact: true }).first().waitFor()
      }
      await task.locator('.ant-modal-close').click()
      await task.waitFor({ state: 'hidden' })
      await card.getByText('本图生成记录', { exact: true }).waitFor()
      console.log('verified record', basis.action, image.file_id, job.task_id)
    }
  }
  assert.deepEqual(await send(looks), before)
  assert.deepEqual(await send(looks + '?include_pending=true'), history)
  assert.equal((await send(controls)).media_calls.length, 8)

  // 对照两个缺少唯一人选的套，先核对阻断，再分别选明确来源、明确留空。
  const stage = async (color, person) => {
    const file = await picture(color, color)
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return { upload_id: (await response.json()).data, view_angle: 'FRONT', actual_actor_id: person?.id }
  }
  for (const [name, other] of [['多人版', replacement], ['部分未知版', null]]) {
    const images = [await stage('orange', actor), await stage(other ? 'green' : 'red', other)]
    await send(looks + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
    await enter(name)
    await button('生成定妆照').click()
    const submitButton = button('生成').last()
    await button('本次演员 · 未选角').waitFor()
    assert.ok(await submitButton.isDisabled())
    const member = label => page.getByRole('checkbox', { name: '补图来源 · ' + label })
    if (other) {
      await member('江涛').check()
      await button('本次演员 · 江涛').waitFor()
    } else {
      await member('实际演员未记录').check()
      assert.ok(await submitButton.isDisabled())
      await button('本次留空').click()
    }
    assert.ok(await submitButton.isEnabled())
    recordEvidence({ name, images, decision: other ? actor.id : null })
  }
  // 同一候选原套先已收到侧面。第二次补图等另一窗口改完以后才返回。
  await enter(work.name)
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const { send: change } = storyboardRequests(peer, controls)
  const target = looks + '/' + work.id
  const lateRef = { source_kind: 'actor', source_id: actor.id, source_image_id: main.id,
    role: 'identity', file_id: main.file_id, view_angle: 'FRONT' }
  await send(controls, { media_hold: true })
  const { task_id } = await send(target + '/tasks', {
    request_id: crypto.randomUUID(), view_angle: 'LEFT', actual_actor_id: actor.id,
    model_id: 'story-image-model', references: [lateRef], additional_instruction: '加长袖口',
  })
  const waitFor = async read => {
    for (let i = 0; i < 120; i++) {
      const value = await read()
      if (value) return value
      await page.waitForTimeout(250)
    }
    assert.fail('未收到补图回执 ' + task_id)
  }
  const { body } = await waitFor(async () => (await send(controls)).media_calls[8])
  assert.ok(body.prompt.includes('加长袖口'))
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), await download(main.file_id))
  const casting = role + '/default-actor'
  const description = '巡夜人，仍保留原工装'
  await change(role, { description, expected_settings: { description: (await change(role)).description } }, 'PATCH')
  await change(casting, { actor_id: null, expected_actor_id: replacement.id }, 'PUT')
  await change(looks + '/preferred', { look_id: updated.id, expected_look_id: null }, 'PUT')
  await editLook(change, target, { description: '金色纽扣' })
  await selectImage(change, target, source.id, 'primary')
  const stale = await page.request.put(casting, { data: { actor_id: actor.id, expected_actor_id: replacement.id } })
  assert.equal(stale.status(), 409)
  await send(casting, previousChoice, 'PUT')
  assert.equal((await change(role)).default_actor_id, null)
  const choice = page.locator('button[aria-pressed]').getByText(remake, { exact: true })
  await choice.click()
  await send(controls, { media_hold: false })
  const task = tasks + '/' + task_id
  await waitFor(async () => (await send(task + '/status')).status === 'succeeded')
  const { outputs, look_basis } = await send(task + '/result')
  assert.equal(outputs.length, 1)
  assert.equal(outputs[0].delivery_status, 'published')
  assert.equal(look_basis.execution_prompt, body.prompt)
  assert.equal(look_basis.model_name, body.model)
  assert.equal(body.n, 1)
  assert.equal(look_basis.count, body.n)
  assert.deepEqual(look_basis.references, [lateRef])
  assert.equal(look_basis.actual_actor.id, actor.id)
  assert.equal(look_basis.look_id, work.id)
  await page.locator('button[aria-pressed=true]').getByText(remake, { exact: true }).waitFor()
  const file = outputs[0].file_id
  assert.equal((await download(file)).readUInt32BE(16), 89)
  await change(target + '/tasks/' + task_id + '/delivery?file_id=' + file, {})
  const final = await send(looks + '?include_pending=true')
  const old = final.find(row => row.id === work.id)
  const current = final.find(row => row.id === updated.id)
  assert.ok(current.preferred)
  assert.deepEqual(current.images, updated.images)
  assert.equal(old.description, '金色纽扣')
  assert.deepEqual(old.images.filter(row => row.is_primary).map(row => row.id), [source.id])
  assert.equal(old.images.length, work.images.length + 1)
  assert.deepEqual(old.images.filter(row => row.is_view_default).map(row => row.id).sort(),
    work.images.filter(row => row.is_view_default).map(row => row.id).sort())
  assert.deepEqual(old.images.map(row => row.file_id).sort(), [...work.images.map(row => row.file_id), file].sort())
  const late = old.images.find(row => row.file_id === file)
  assert.equal(late.actual_actor.id, actor.id)
  assert.equal(old.tasks.find(row => row.task_id === task_id).archived_file_id, file)
  assert.equal((await send(role)).default_actor_id, null)
  assert.equal((await send(role)).description, description)
  recordEvidence({ task_id, file, old: old.id, preferred: current.id, stale: stale.status(), body: body.prompt })
  const runtime = await send(controls)
  assert.equal(runtime.media_calls.length, 9)
  assert.deepEqual(runtime.calls, [])
  recordEvidence({ media: runtime.media_calls.length, calls: runtime.calls })
} finally {
  await cleanup()
}
