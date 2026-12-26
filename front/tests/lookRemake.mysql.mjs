import { retryLookAngle } from './retryLookAngle.mjs'
import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' }, prefix: 'jellyfish-s05a4-t35-', port: 25352, apiPort: 25353,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const a = await create('actor', '江涛')
  const b = await create('actor', '张晨')
  const role = entities + 'character/' + (await create('character', '林渡')).id
  await assignActor(send, role, a.id)
  const looks = role + '/looks'
  const file = { name: '江涛.png', mimeType: 'image/png', buffer: await page.screenshot() }
  page.setDefaultTimeout(12000)
  await page.setContent('<body style="background:coral">张晨</body>')
  const photo = { ...file, name: '张晨.png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 240, height: 160 } }) }
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file: photo } })
  const front = await send(entities + 'actor/' + b.id + '/images', { file_id: (await upload.json()).data.id, view_angle: 'FRONT' })
  const bytes = new Map([[front.file_id, photo.buffer]])
  const stage = async () => {
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const member = async actor => ({ upload_id: await stage(), view_angle: 'FRONT', actual_actor_id: actor?.id })
  const saved = await send(looks + '/confirm-uploads', {
    name: '工装', request_id: crypto.randomUUID(),
    images: [await member(a)],
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    const differences = page.waitForResponse(r => r.url().endsWith('/casting-differences'))
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
    return (await (await differences).json()).data
  }
  await assignActor(send, role, b.id)
  const work = await editLook(send, looks + '/' + saved.id, { description: '巡夜工装', costume: '夹克', props: '眼镜' })
  const derive = looks + '/' + work.id + '/derive'
  const { derived_from: _origin, tasks: _tasks, ...expected_source } = work
  const body = { name: '夜班', request_id: crypto.randomUUID(), images: [], expected_source, remake_actor_id: b.id, costume: '夹克' }
  const pending = await send(derive, body)
  assert.deepEqual(pending.images, [])
  assert.equal(pending.costume, '夹克')
  assert.equal(pending.derived_from.look_id, work.id)
  assert.deepEqual(await send(derive, body), pending)
  await assert.rejects(send(derive, { ...body, request_id: crypto.randomUUID(), remake_actor_id: a.id }), /409/)
  await assert.rejects(send(derive, { ...body, request_id: crypto.randomUUID(), remake_actor_id: undefined }), /422/)
  const discard = await send(derive, { ...body, request_id: crypto.randomUUID(), name: '待删' })
  const remove = looks + '/' + discard.id + '/remove'
  await assert.rejects(send(remove, { ...discard, costume: null }), /409/)
  await send(remove, discard)
  await assert.rejects(send(looks + '/' + pending.id + '/uploads', { images: [await member(a)] }), /409/)
  const tasks = looks + '/' + pending.id + '/tasks'
  const generation = { model_id: 'story-image-model', view_angle: 'FRONT', actual_actor_id: b.id }
  await assert.rejects(send(tasks, { ...generation, request_id: crypto.randomUUID(), references: [] }), /422/)
  await assert.rejects(send(tasks, { ...generation, request_id: crypto.randomUUID(), actual_actor_id: a.id,
    references: [{ file_id: front.file_id, source_id: b.id, source_kind: 'actor', source_image_id: front.id, role: 'identity' }] }), /422/)
  await assert.rejects(send(tasks, { ...generation, request_id: crypto.randomUUID(), in_place_trial: true,
    references: [{ file_id: front.file_id, source_id: b.id, source_kind: 'actor', source_image_id: front.id, role: 'identity' }] }), /422/)
  assert.equal((await open()).length, 1)
  const all = () => send(looks + '?include_pending=true')
  bytes.set(work.images[0].file_id, file.buffer)
  await button('按新人重制').click()
  await page.getByRole('checkbox', { name: /巡夜工装/ }).check()
  await button('取消衍生').click()
  await button('放弃修改并离开').click()
  await open()
  assert.equal((await all()).length, 2)
  assert.deepEqual((await send(controls)).media_calls, [])
  const trial = async () => {
    await button('按新人重制').click()
    await button('在原套试做').click()
    await button('移除参考：张晨').waitFor()
    await page.getByLabel('本次造型说明').fill('巡夜工装')
  }
  await trial()
  await button('取消').last().click()
  await open()
  assert.deepEqual((await send(looks)).find(row => row.id === work.id), work)
  assert.equal((await send(role)).default_actor_id, b.id)
  assert.deepEqual((await send(controls)).media_calls, [])
  const submit = async (name, expected, text) => {
    const pending = page.waitForResponse(r => r.url().includes(work.character_id + '/looks/') && r.url().endsWith('/tasks'))
    await button('生成').last().click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const input = response.request().postDataJSON()
    assert.equal(input.model_id, 'story-image-model')
    assert.equal(input.view_angle, 'FRONT')
    assert.equal(input.actual_actor_id, b.id)
    assert.deepEqual(input.references.map(ref => [ref.file_id, ref.role]), expected)
    const task = (await response.json()).data.task_id
    await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
    await open()
    const target = (await send(role + '/looks?include_pending=true')).find(row => row.name === name)
    const inPlace = target.id === work.id
    assert.equal(target.tasks.length, inPlace ? 2 : 1)
    assert.equal(target.images.length, inPlace ? 2 : 1)
    const { look_basis } = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(look_basis.action, inPlace ? 'trial' : 'remake')
    const record = target.tasks.find(row => row.task_id === task).generation
    const result = target.images.find(row => row.id !== work.images[0].id)
    assert.deepEqual(record.references, input.references.map(ref =>
      ({ source_kind: null, source_id: null, source_image_id: null, ...ref })))
    assert.equal(record.execution_prompt, text)
    assert.equal(record.file_id, result.file_id)
    assert.notEqual(result.file_id, work.images[0].file_id)
    assert.equal(record.actual_actor.id, b.id)
    assert.equal(result.actual_actor.id, b.id)
    assert.equal(result.view_angle, 'FRONT')
    const { body } = (await send(controls)).media_calls.at(-1)
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.prompt, text)
    assert.equal(body.n, 1)
    assert.equal(body.images.length, expected.length)
    body.images.forEach((image, i) => assert.ok(Buffer.from(image.image_url.split(',')[1], 'base64').equals(bytes.get(expected[i][0]))))
    process.stdout.write(JSON.stringify({ task, input, body, target }) + '\n')
  }
  const remake = async name => {
    await button('按新人重制').click()
    assert.equal(await page.getByLabel('新套名称').inputValue(), '工装 · 张晨')
    await page.getByLabel('新套名称').fill(name)
    for (const value of [/巡夜工装/, /夹克/, /眼镜/]) await page.getByRole('checkbox', { name: value }).check()
    await button('保存并配置生成').click()
    await button('移除参考：张晨').waitFor()
    const target = (await all()).find(row => row.name === name)
    assert.deepEqual(target.images, [])
    assert.equal(target.derived_from.look_id, work.id)
    assert.equal(target.derived_from.remake_actor_id, b.id)
    assert.equal(target.props, '眼镜')
  }
  const preview = async () => {
    await button('预览提示词').click()
    const text = await page.getByLabel('最终提示词').inputValue()
    for (const value of ['巡夜工装', '夹克', '眼镜', '图 1：身份参考']) assert.ok(text.includes(value), text)
    return text
  }
  await remake('新版')
  await submit('新版', [[front.file_id, 'identity']], await preview())
  await remake('沿用造型')
  await page.getByRole('checkbox', { name: /江涛.*仅作造型参考/ }).check()
  const text = await preview()
  assert.match(text, /图 2：设计参考/)
  assert.match(text, /图 2 造型参考：仅参考造型/)
  await submit('沿用造型', [[front.file_id, 'identity'], [work.images[0].file_id, 'design']], text)
  assert.deepEqual((await send(looks)).find(row => row.id === work.id), work)
  assert.equal((await send(role)).default_actor_id, b.id)
  await remake('雨夜版')
  await send(controls, { media_fail_next: true })
  await button('生成').last().click()
  await page.getByText('生成失败', { exact: true }).first().waitFor({ timeout: 30000 })
  await open()
  await page.locator('button[aria-pressed]').getByText('雨夜版', { exact: true }).click()
  await page.getByText('生成失败', { exact: true }).first().waitFor()
  const failed = (await all()).find(row => row.name === '雨夜版')
  assert.deepEqual(failed.images, [])
  assert.equal(failed.tasks.length, 1)
  assert.equal(failed.tasks[0].status, 'failed')
  assert.equal(failed.description, '巡夜工装')
  assert.deepEqual((await send(looks)).find(row => row.id === work.id), work)
  assert.equal((await send(role)).default_actor_id, b.id)
  const others = rows => rows.filter(row => row.id !== work.id)
  const before = others(await all())
  await open()
  await trial()
  await send(controls, { media_fail_next: true })
  await button('生成').last().click()
  await page.getByText('生成失败', { exact: true }).first().waitFor({ timeout: 30000 })
  await open()
  const attempt = (await all()).find(row => row.id === work.id)
  assert.equal(attempt.tasks.length, 1)
  assert.equal(attempt.tasks[0].status, 'failed')
  assert.deepEqual({ ...attempt, tasks: [] }, work)
  assert.equal((await send(role)).default_actor_id, b.id)
  assert.deepEqual(others(await all()), before)
  await trial()
  await page.getByRole('checkbox', { name: /江涛.*仅作造型参考/ }).check()
  const instructions = await preview()
  assert.match(instructions, /图 2 造型参考：仅参考造型/)
  assert.match(instructions, /本次造型说明：巡夜工装/)
  await submit('工装', [[front.file_id, 'identity'], [work.images[0].file_id, 'design']], instructions)
  await page.getByText('多人', { exact: true }).first().waitFor()
  const after = await all()
  assert.deepEqual(others(after), before)
  const mixed = after.find(row => row.id === work.id)
  assert.deepEqual(mixed.images.find(row => row.id === work.images[0].id), work.images[0])
  assert.equal((await send(role)).default_actor_id, b.id)
  const { media_calls, calls } = await send(controls)
  assert.equal(media_calls.length, 5)
  assert.deepEqual(calls, [])
  process.stdout.write(JSON.stringify({ pending, failed, work }) + '\n')
  await retryLookAngle({ device, controls, looks, look: work, action: 'trial', input: {
    in_place_trial: true, actual_actor_id: b.id, additional_instruction: '本次试做',
    references: [{ file_id: front.file_id, source_id: b.id, source_kind: 'actor', source_image_id: front.id, role: 'identity' }],
  } })
} finally {
  await cleanup()
}
