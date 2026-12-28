import { createHash } from 'node:crypto'
import { reopenJourney } from './personJourneyReopen.mjs'
import { retryReceipt } from './personReceipt.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
const updateLayouts = process.env.S05A3_LAYOUTS === "actorUpdate"
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t51-', port: updateLayouts ? 25639 : 25512, apiPort: updateLayouts ? 26639 : 25513,
  env: { LOOK_ANGLE_FIXTURE: '1', RECORD_IMAGE_DIGEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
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
  const originals = new Map()
  const png = color => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const add = async (color, label, actor = local) => {
    await reopen(actor)
    const buffer = png(color)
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
  const back = await add('yellow', '背面')
  const excluded = await add('blue', '侧面')
  const roles = studio + '/entities/character'
  const sourceRole = await send(roles, {
    id: crypto.randomUUID(), project_id: project.id, name: '船长', description: '甲专属要求', default_actor_id: local.id,
  })
  const sourceLooks = roles + '/' + sourceRole.id + '/looks'
  const uniform = await send(sourceLooks + '/from-profile', {
    name: '甲专属制服', request_id: crypto.randomUUID(), actor_id: local.id, profile_image_id: excluded.id, file_id: excluded.file_id,
  })
  // 让甲在入库前已有真实任务和归档，避免用空任务列表证明隔离。
  const sourceTask = await send(sourceLooks + '/' + uniform.id + '/tasks', {
    request_id: crypto.randomUUID(), view_angle: excluded.view_angle, model_id: 'story-image-model',
    mode: 'edit', actual_actor_id: local.id, look_image_id: uniform.images[0].id, edit_instruction: '增加银扣',
  })
  for (let i = 0; i < 120; i++) {
    const task = await send(tasks + '/' + sourceTask.task_id + '/status')
    if (['succeeded', 'failed', 'cancelled'].includes(task.status)) break
    await page.waitForTimeout(250)
  }
  const sourceResult = await send(tasks + '/' + sourceTask.task_id + '/result')
  assert.equal(sourceResult.status, 'succeeded')
  const readUniform = async () => (await send(sourceLooks + '?include_pending=true'))[0]
  const savedUniform = await readUniform()
  assert.equal(savedUniform.tasks[0].task_id, sourceTask.task_id)
  assert.equal(savedUniform.tasks[0].delivery_status, 'published')
  // 串行任务每步只增一笔实收，保存已按响应摘要核准的字节供局改使用。
  const verified = new Map()
  const verifyOutput = async (task, file, call) => {
    const response = await page.request.get(studio + '/files/' + file + '/download')
    assert.equal(response.status(), 200)
    const bytes = await response.body()
    const digest = createHash('sha256').update(bytes).digest('hex')
    process.stdout.write(['OUTPUT', task, file, digest].join(' ') + '\n')
    assert.equal(bytes.readUInt32BE(16), 81 + verified.size)
    assert.equal(digest, call.digest)
    verified.set(file, bytes)
  }
  const sourceCalls = (await send(controls)).media_calls
  assert.equal(sourceCalls.length, 1)
  const sourceFile = savedUniform.tasks[0].generation.file_id
  assert.equal(sourceResult.outputs[0].file_id, sourceFile)
  assert.equal(savedUniform.tasks[0].archived_file_id, sourceFile)
  await verifyOutput(sourceTask.task_id, sourceFile, sourceCalls[0])
  assert.deepEqual(Buffer.from(sourceCalls[0].body.images[0].image_url.split(',')[1], 'base64'), originals.get('blue'))
  process.stdout.write(JSON.stringify({ sourceRole: sourceRole.id, look: uniform.id, task: sourceTask.task_id,
    file: savedUniform.tasks[0].generation.file_id }) + '\n')
  const beforeTasks = await send(tasks)
  const target = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '项目乙', style: '真人都市',
  })
  const submit = async (label, suffix, method = 'POST') => {
    if (['/publish-to-library', '/actor/image-source'].includes(suffix)) {
      await retryReceipt(page, peer, api, '**' + suffix, data => data.id)
    }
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
  const role = await send(studio + '/entities/character', { id: crypto.randomUUID(), project_id: target.id, name: '林渡' })
  const entity = studio + '/entities/character/' + role.id
  const first = await importCopy('江涛')
  const second = await importCopy('乙二')
  const copies = [local, library, first, second]
  const path = actor => actors + '/' + actor.id
  const snapshot = () => Promise.all(copies.map(async actor => ({
    actor: await send(path(actor)), photos: await rows(actor),
  })))
  const initial = await snapshot()
  assert.equal(new Set(initial.flatMap(entry => entry.photos.map(row => row.id))).size, 9)
  assert.deepEqual(await readUniform(), savedUniform)
  assert.deepEqual(await send(entity + '/looks'), [])
  assert.deepEqual((await send(roles + '?project_id=' + target.id)).items.map(row => row.id), [role.id])
  assert.ok(!JSON.stringify(initial.slice(1)).includes('甲专属'))
  const files = new Set()
  const download = async row => (await page.request.get(studio + '/files/' + row.file_id + '/download')).body()
  for (const [i, { actor, photos }] of initial.entries()) {
    assert.equal(actor.hair, '短发')
    assert.equal(photos.length, i ? 2 : 3)
    for (const row of photos) {
      assert.equal(row.is_primary, row.view_angle === front.view_angle)
      assert.equal(row.is_view_default, true)
      assert.ok(!files.has(row.file_id))
      files.add(row.file_id)
      const color = row.view_angle === front.view_angle ? 'red' : row.view_angle === back.view_angle ? 'yellow' : 'blue'
      assert.ok(!i || color !== 'blue')
      assert.deepEqual(await download(row), originals.get(color))
    }
  }
  const edit = async (actor, value, previous) => send(path(actor), {
    facial_features: value, expected_settings: { facial_features: previous },
  }, 'PATCH')
  await edit(first, '眉尾浅疤', initial[2].actor.facial_features)
  const edited = await snapshot()
  assert.equal(edited[2].actor.facial_features, '眉尾浅疤')
  for (const i of [0, 1, 3]) assert.deepEqual(edited[i], initial[i])
  if (updateLayouts) {
    const { actorUpdateLayouts } = await import('./actorUpdateLayouts.mjs')
    await actorUpdateLayouts({ device, origin, send, snapshot, libraryUrl: path(library), edited })
  }
  for (const push of [true, false]) {
    if (!push) await edit(library, '左眉有痣', '眉尾浅疤')
    const saved = await snapshot()
    await reopen(first)
    await button('更多操作').click()
    await menu(push ? '更新导入来源' : '从导入来源更新项目').click()
    const direction = push ? '项目资源 · 江涛 → 资产库 · 江涛' : '资产库 · 江涛 → 项目资源 · 江涛'
    await page.getByText(direction, { exact: true }).waitFor()
    const face = page.getByRole('region', { name: '五官特征', exact: true })
    await face.getByRole('button', { name: push ? '采用项目值' : '采用库端值' }).click()
    await button('预览更新').click()
    await submit('确认更新', '/' + (push ? first : library).id + '/update-library-copy')
    const current = await snapshot()
    const index = push ? 1 : 2
    for (const i of [0, 1, 2, 3]) {
      if (i !== index) assert.deepEqual(current[i], saved[i])
      assert.deepEqual(current[i].photos, initial[i].photos)
    }
    assert.equal(current[index].actor.facial_features, push ? '眉尾浅疤' : '左眉有痣')
    process.stdout.write(JSON.stringify({ direction, target: current[index].actor.id, value: current[index].actor.facial_features }) + '\n')
  }
  assert.deepEqual(await send(tasks), beforeTasks)
  for (const i of [1, 2, 3]) {
    const actor = initial[i].actor
    assert.ok(!actor.default_actor_id && !actor.looks?.length && !actor.tasks?.length)
  }
  const open = async () => {
    await page.goto(origin + '/projects/' + target.id + '?tab=roles')
    await button('林渡').click()
  }
  await open()
  await button('默认演员 · 未选角').click()
  await button('从资产库导入演员').click()
  await button('选择江涛').click()
  await button('再次导入').waitFor()
  assert.equal(await page.getByRole('radio', { name: /^复用/ }).count(), 2)
  await page.getByRole('radio', { name: '复用江涛', exact: true }).check()
  assert.equal((await send(entity)).default_actor_id, null)
  await submit('选用项目演员', '/default-actor', 'PUT')
  await open()
  assert.equal((await send(entity)).default_actor_id, first.id)
  process.stdout.write(JSON.stringify({ initial, role: await send(entity) }) + '\n')
  const chosen = initial[2].photos.find(row => !row.is_primary)
  await button('用档案照 #' + chosen.id + ' 建套').click()
  await page.getByRole('dialog', { name: '档案照建套' }).getByRole('textbox').fill('工装')
  const work = await submit('确认建套', '/from-profile')
  assert.equal(chosen.view_angle, 'BACK')
  assert.equal(work.images[0].actual_actor.profile_image_id, chosen.id)
  assert.equal(work.images[0].file_id, chosen.file_id)
  assert.equal(work.images[0].actual_actor.id, first.id)
  assert.deepEqual((await send(controls)).media_calls, sourceCalls)
  process.stdout.write(JSON.stringify({ work }) + '\n')
  const replacement = await send(actors, { id: crypto.randomUUID(), project_id: target.id, name: '张晨' })
  const portrait = await add('coral', '正面', replacement)
  await add('green', '正面', library)
  await add('purple', '正面', second)
  await send(path(library), { name: '江涛新名', expected_settings: { name: library.name } }, 'PATCH')
  const updated = await snapshot()
  assert.deepEqual(updated.map(entry => entry.actor.name), ['江涛', '江涛新名', '江涛', '乙二'])
  assert.deepEqual(updated.map(entry => entry.photos.length), [3, 3, 2, 3])
  assert.deepEqual(updated[2].photos, initial[2].photos)
  const looks = () => send(entity + '/looks?include_pending=true')
  assert.deepEqual((await looks())[0].images, work.images)
  assert.deepEqual(await download(chosen), originals.get('yellow'))
  process.stdout.write(JSON.stringify({ updated, replacement, portrait }) + '\n')
  const primary = initial[2].photos.find(row => row.is_primary)
  const openWork = async () => {
    await open()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  }
  const materials = []
  for (const [kind, name, color] of [['costume', '夹克', 'pink'], ['prop', '眼镜', 'lime']]) {
    const url = studio + '/entities/' + kind
    const resource = await send(url, { id: crypto.randomUUID(), project_id: target.id, name })
    const buffer = png(color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: target.id, file: { name: name + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    const image = await send(url + '/' + resource.id + '/images', { file_id, view_angle: 'FRONT' })
    materials.push({ kind, name, buffer, image, resource })
  }
  const actions = ['create', 'append', 'edit', 'remake', 'trial']
  let count = 0
  const generate = async (name, actor, angle, { withDesign, source } = {}) => {
    const identity = actor === first ? primary : portrait
    const expected = [[identity.file_id, 'identity', originals.get(actor === first ? 'red' : 'coral')]]
    if (withDesign) expected.push([chosen.file_id, 'design', originals.get('yellow')])
    if (source) {
      expected.splice(0, 1, [source.file_id, 'design', verified.get(source.file_id)])
      await page.getByLabel('修改要求').fill('加白边')
      await page.getByLabel('保持内容').fill('保留银扣')
    } else {
      await button('移除参考：' + actor.name).waitFor()
      await page.getByLabel('本次附加要求').fill('保留银扣')
    }
    if (actor === replacement) {
      for (const item of materials) {
        await button('添加参考图片').click()
        await menu(item.kind === 'costume' ? '选择参考服装' : '选择参考道具').click()
        await page.locator('.resource-reference-toolbar').getByText('项目资源', { exact: true }).click()
        await button('选择参考资源 ' + item.name).click()
        await button('应用参考').click()
        expected.push([item.image.file_id, item.kind, item.buffer])
      }
    }
    const rendered = page.waitForResponse(r => r.url().endsWith('/assets/draft/render'))
    await button('预览提示词').click()
    const preview = await rendered
    const draft = preview.request().postDataJSON()
    const { render_id } = (await preview.json()).data
    const prompt = await page.getByLabel('最终提示词').inputValue()
    await page.getByText('生成参数', { exact: true }).click()
    const params = await page.getByRole('region', { name: '生成参数' }).innerText()
    assert.match(params, /gpt-image-1/)
    assert.match(params, angle === 'LEFT' ? /侧面.*1 张/ : /正面.*1 张/)
    assert.match(prompt, /保留银扣/)
    if (source) assert.match(prompt, /加白边/)
    else assert.match(prompt, /图 1：身份参考/)
    if (actor === replacement) {
      assert.ok(prompt.includes(withDesign ? '图 3：服装参考' : '图 2：服装参考'))
      assert.ok(prompt.includes(withDesign ? '图 4：道具参考' : '图 3：道具参考'))
    }
    if (withDesign) assert.match(prompt, /图 2 造型参考：仅参考造型/)
    const pending = page.waitForResponse(r => r.url().includes(role.id + '/looks/') && r.url().endsWith('/tasks'))
    await button('生成').last().click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const input = response.request().postDataJSON()
    const receipt = (await response.json()).data
    process.stdout.write(JSON.stringify({ name, draft, params, render_id, input, receipt, prompt }) + '\n')
    assert.equal(input.expected_render_id, render_id)
    assert.deepEqual(input.references, draft.references)
    assert.equal(input.actual_actor_id, actor.id)
    assert.equal(input.view_angle, angle)
    assert.equal(input.model_id, 'story-image-model')
    if (source) assert.equal(input.look_image_id, source.id)
    else {
      assert.equal(input.references[0].source_id, actor.id)
      assert.equal(input.references[0].source_image_id, identity.id)
    }
    if (actor === replacement) {
      for (const item of materials) {
        const ref = input.references.find(row => row.role === item.kind)
        assert.equal(ref.source_id, item.resource.id)
        assert.equal(ref.source_image_id, item.image.id)
      }
    }
    assert.deepEqual(input.references.map(ref => [ref.file_id, ref.role]), expected.map(row => row.slice(0, 2)))
    // 原套可能已显示上一张图的成功提示。只等待本次任务终态，再一次性核对成员和任务。
    const status = tasks + '/' + receipt.task_id + '/status'
    for (let i = 0; i < 120; i++) {
      const task = await send(status)
      if (['succeeded', 'failed', 'cancelled'].includes(task.status)) break
      await page.waitForTimeout(250)
    }
    await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
    await openWork()
    const result = await send(tasks + '/' + receipt.task_id + '/result')
    assert.equal(result.status, 'succeeded')
    const look = (await looks()).find(row => row.name === name)
    const job = look.tasks.find(row => row.task_id === receipt.task_id)
    const { media_calls, calls } = await send(controls)
    assert.deepEqual(calls, [])
    assert.equal(media_calls.length, sourceCalls.length + ++count)
    const { body } = media_calls.at(-1)
    process.stdout.write(JSON.stringify({ result, look, body }) + '\n')
    const basis = result.look_basis
    assert.equal(basis.action, actions[count - 1])
    assert.equal(basis.actual_actor.id, actor.id)
    assert.equal(basis.look_id, look.id)
    assert.equal(basis.view_angle, angle)
    assert.equal(basis.count, 1)
    assert.equal(basis.execution_prompt, prompt)
    assert.deepEqual(basis.reference_file_ids, expected.map(row => row[0]))
    assert.equal(job.delivery_status, 'published')
    const record = job.generation
    assert.equal(job.archived_file_id, record.file_id)
    assert.equal(result.outputs[0].file_id, record.file_id)
    assert.deepEqual(record.references, input.references.map(ref =>
      ({ source_kind: null, source_id: null, source_image_id: null, view_angle: null, ...ref })))
    assert.deepEqual(basis.references, record.references)
    assert.equal(record.execution_prompt, prompt)
    const member = look.images.find(row => row.file_id === record.file_id)
    await verifyOutput(job.task_id, member.file_id, media_calls.at(-1))
    assert.equal(member.view_angle, angle)
    assert.deepEqual(member.actual_actor, record.actual_actor)
    assert.equal(member.actual_actor.id, actor.id)
    assert.equal(body.prompt, prompt)
    assert.equal(body.model, record.model_name)
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.n, 1)
    assert.deepEqual(Object.keys(body).sort(), ['images', 'model', 'n', 'prompt'])
    assert.equal(body.images.length, expected.length)
    body.images.forEach((image, i) => assert.deepEqual(Buffer.from(image.image_url.split(',')[1], 'base64'), expected[i][2]))
    return look
  }
  await openWork()
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('雨夜')
  await button('保存并配置生成').click()
  await button('本次演员 · 江涛').waitFor()
  const rain = await generate('雨夜', first, 'FRONT')
  await open()
  await button('默认演员 · 江涛').click()
  await page.getByRole('radio', { name: '张晨', exact: true }).check()
  await submit('保存选角', '/default-actor', 'PUT')
  await openWork()
  assert.equal((await send(entity)).default_actor_id, replacement.id)
  await button('生成定妆照').click()
  await button('本次演员 · 江涛').waitFor()
  await page.getByText('沿用整套演员 · 当前选角为张晨', { exact: true }).waitFor()
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面', { exact: true }).click()
  await angles.getByText('正面', { exact: true }).click()
  const supplemented = await generate('工装', first, 'LEFT')
  assert.equal(supplemented.images.length, 2)
  assert.deepEqual(supplemented.images.find(row => row.id === work.images[0].id), work.images[0])
  assert.ok(supplemented.images.every(image => image.actual_actor.id === first.id))
  const source = supplemented.images.find(image => image.view_angle === 'LEFT')
  assert.equal(source.is_primary, false)
  const group = page.getByRole('group').filter({ has: page.locator('img[src*="' + source.file_id + '"]') })
  await group.getByRole('button', { name: '局部修改', exact: true }).click()
  await page.getByText('实际演员 · 江涛', { exact: true }).first().waitFor()
  const adjusted = await generate('工装', first, 'LEFT', { source })
  assert.equal(adjusted.images.length, 3)
  for (const old of supplemented.images) assert.deepEqual(adjusted.images.find(row => row.id === old.id), old)
  await page.getByRole('group', { name: '背面图片' }).getByRole('button', { name: '按新人重制' }).click()
  assert.equal(await page.getByLabel('新套名称').inputValue(), '工装 · 张晨')
  await button('保存并配置生成').click()
  const remake = await generate('工装 · 张晨', replacement, 'FRONT')
  assert.equal(remake.derived_from.look_id, work.id)
  assert.equal(remake.images.length, 1)
  await page.getByRole('group', { name: '背面图片' }).getByRole('button', { name: '按新人重制' }).click()
  await button('在原套试做').click()
  await page.locator('.ant-space').filter({ has: page.locator('img[src*="' + chosen.file_id + '"]') })
    .filter({ has: page.getByRole('checkbox', { name: /江涛.*仅作造型参考/ }) }).last()
    .getByRole('checkbox', { name: /江涛.*仅作造型参考/ }).check()
  const mixed = await generate('工装', replacement, 'FRONT', { withDesign: true })
  assert.equal(mixed.id, work.id)
  assert.equal(mixed.images.length, 4)
  for (const old of adjusted.images) assert.deepEqual(mixed.images.find(row => row.id === old.id), old)
  await page.getByText('多人', { exact: true }).first().waitFor()
  const final = await looks()
  if (process.env.S05A3_LAYOUTS === 'cast') {
    const { checkCastLayouts } = await import('./castLayouts.mjs')
    await checkCastLayouts({ device, origin, target, role, primary, first, replacement, source, remake, final, controls, send, entity })
  }
  assert.equal(final.length, 3)
  for (const saved of [rain, remake]) assert.deepEqual(final.find(row => row.id === saved.id).images, saved.images)
  assert.equal((await send(entity)).default_actor_id, replacement.id)
  await page.locator('button[aria-pressed]').getByText(remake.name, { exact: true }).click()
  await page.locator('img[src*="' + remake.images[0].file_id + '"]').first().waitFor()
  for (const { actor } of updated) await reopen(actor)
  assert.deepEqual(await snapshot(), updated)
  assert.deepEqual(await readUniform(), savedUniform)
  const { review } = await send(path(library) + '/removal')
  const removed = await page.request.delete(path(library) + '?review=' + review)
  assert.ok(removed.ok(), await removed.text())
  assert.equal((await page.request.get(path(library))).status(), 404)
  await openWork()
  assert.deepEqual(await looks(), final)
  for (const i of [0, 2, 3]) {
    const { actor, photos } = updated[i]
    await reopen(actor)
    assert.deepEqual(await rows(actor), photos)
  }
  assert.deepEqual(await download(chosen), originals.get('yellow'))
  const runtime = await send(controls)
  assert.deepEqual(runtime.calls, [])
  assert.equal(runtime.media_calls.length, 6)
  assert.equal(new Set(runtime.media_calls.map(call => call.digest)).size, 6)
  process.stdout.write(JSON.stringify({ final, role: await send(entity) }) + '\n')
  await reopenJourney({
    pages: [page, peer], device, api, studio, role: await send(entity), looks: final, verified,
    actors: [[local, updated[0].photos], [first, updated[2].photos], [second, updated[3].photos],
      [replacement, await rows(replacement)]],
    tasks: [[sourceTask.task_id, sourceFile]],
  })
} finally {
  await cleanup()
}
