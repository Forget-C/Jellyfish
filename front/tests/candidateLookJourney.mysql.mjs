// 52 从未保存角色的归档候选连续制作工装、补图、换角重制及局改。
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
  const candidate = async (appearance, expected) => {
    await field('外貌要求').fill(appearance)
    const preview = await field('最终提示词').inputValue()
    assert.equal(preview, expected)
    const [item] = await submit(appearance, [])
    const result = await send(api + '/api/v1/film/tasks/' + item.task + '/result')
    const basis = result.metadata.appearance_candidate
    assert.equal(basis.execution_prompt, preview)
    assert.deepEqual([basis.model_name, basis.target_ratio, basis.count], ['gpt-image-1', '1:1', 1])
    assert.deepEqual(basis.references, [])
    recordEvidence({ preview, basis, outputs: result.outputs })
    return item
  }
  const first = await candidate('短发，眉尾有痣', defaultPrompt('短发，眉尾有痣') + '\n本次建议：临时试银发')
  await button('继续调整').click()
  const second = await candidate('长发', defaultPrompt('长发'))
  assert.deepEqual(await list('actor'), [])
  assert.deepEqual(await list('character'), [])
  const tasks = api + '/api/v1/film/tasks'
  const rows = (await send(tasks + '?project_id=' + project.id)).items
  assert.equal(rows.length, 2)
  for (const row of rows) assert.deepEqual([row.target_type, row.target_id], ['appearance_candidate', project.id])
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
    await button('第 2 批 · 1 张').waitFor({ timeout: 5000 })
    return appearanceSelection({ page, api, studio, send, button })
  }
  const { choose } = await recover()
  await choose(1, first)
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
  assert.deepEqual((await send(path + '/images')).items.map(item => item.file_id), [first.file])
  assert.deepEqual((await send(path + '/removal')).roles, [])
  assert.deepEqual(await list('character'), [])
  const saved = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await button('创建并选用').click()
  const creation = await saved
  assert.equal(creation.status(), 201, await creation.text())
  const role = entities + 'character/' + creation.request().postDataJSON().id
  assert.equal((await send(role)).default_actor_id, actor.id)
  assert.deepEqual((await send(path + '/removal')).roles, ['林渡'])
  assert.deepEqual((await send(studio + '/files/' + second.file)).asset_locations, [])
  const { media_calls } = await send(controls)
  assert.deepEqual(media_calls.map(call => call.body.prompt), [defaultPrompt('短发，眉尾有痣') + '\n本次建议：临时试银发', defaultPrompt('长发')])
  for (const { body } of media_calls) {
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.n, 1)
    assert.equal(body.response_format, 'url')
    assert.equal(body.images, undefined)
  }
  const [selected] = (await send(path + '/images')).items
  recordEvidence({ project, first, second, selected, media_calls })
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
  const main = await photo('actor', actor, 'yellow')
  await send(path + '/images/' + main.id, {
    is_primary: true, expected_choice: { file_id: main.file_id, view_angle: main.view_angle, primary: selected.id },
  }, 'PATCH')
  assert.equal((await send(path + '/images')).items.find(row => row.id === selected.id).is_primary, false)
  recordEvidence({ main })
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
  await button('正面 #' + main.id).click()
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
  for (const [index, candidate] of [first, second].entries()) {
    assert.equal((await download(candidate.file)).readUInt32BE(16), 81 + index)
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
    assert.equal(basis.action, ['create', 'append', 'remake', 'edit'][number - 3])
    assert.equal(job.archived_file_id, member.file_id)
    assert.deepEqual(basis.references.map(ref => [ref.file_id, ref.role]), refs)
    if (number === 3) {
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

  const front = await generate('工装', actor, 'FRONT', [[first.file, 'identity'], [coat.file_id, 'costume'], [glasses.file_id, 'prop']], 3)

  await page.reload()
  await button('林渡').click()
  await button('默认演员 · 江涛').click()
  await page.getByRole('radio', { name: '张晨', exact: true }).check()
  await button('保存选角').click()
  await button('默认演员 · 张晨').waitFor()
  await enter('工装')
  await button('生成定妆照').click()
  await button('本次演员 · 江涛').waitFor()
  await page.getByText('沿用整套演员 · 当前选角为张晨', { exact: true }).waitFor()
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面', { exact: true }).click()
  await angles.getByText('正面', { exact: true }).click()
  const source = await generate('工装', actor, 'LEFT', [[main.file_id, 'identity']], 4)
  assert.equal(source.is_primary, false)

  await enter('工装')
  await page.getByRole('group', { name: /^正面/ }).getByRole('button', { name: '按新人重制' }).click()
  const remake = '工装 · 张晨'
  assert.equal(await page.getByLabel('新套名称').inputValue(), remake)
  await button('保存并配置生成').click()
  await button('移除参考：张晨').waitFor()
  const fresh = await generate(remake, replacement, 'FRONT', [[next.file_id, 'identity']], 5)
  await enter('工装')
  const group = page.getByRole('group').filter({ has: page.locator('img[src*="' + source.file_id + '"]') })
  await group.getByRole('button', { name: '局部修改', exact: true }).click()
  await page.getByLabel('修改要求').fill('右肩加银扣')
  await page.getByLabel('保持内容').fill('保留袖口')
  const result = await generate('工装', actor, 'LEFT', [[source.file_id, 'design']], 6, source)
  assert.notEqual(result.id, source.id)

  const before = await send(looks)
  const work = before.find(look => look.name === '工装')
  const updated = before.find(look => look.name === remake)
  assert.equal(work.images.length, 3)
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
  recordEvidence({ work, updated })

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
  const runtime = await send(controls)
  assert.equal(runtime.media_calls.length, 6)
  assert.deepEqual(runtime.calls, [])
  recordEvidence({ media: runtime.media_calls.length, calls: runtime.calls })
} finally {
  await cleanup()
}
