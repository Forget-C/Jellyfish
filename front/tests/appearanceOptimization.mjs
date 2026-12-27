import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { recordEvidence } from './appearance-evidence.mjs'

// 未建演员时直接优化。暂停领取以便在返回前改写输入，另排队一笔明确受理的图片任务。
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'e4_t58-', port: 28358, apiPort: 29358,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', PORTRAIT_TEXT_HTTP: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '保密身份：工程师。外貌：短发，清瘦。',
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const optimize = async (text, scope, verify) => {
    const appearance = page.getByRole('textbox', { name: '外貌要求', exact: true })
    await appearance.fill(text)
    await send(controls, { pause_worker: true })
    const pending = page.waitForResponse(r => r.url().endsWith('/appearance-assistance') && r.request().method() === 'POST')
    await button('优化提示词').click()
    const receipt = await pending
    assert.deepEqual(receipt.request().postDataJSON(), { action: 'optimize', text })
    const id = (await receipt.json()).data.task_id
    await appearance.fill('人工改写')
    await send(controls, { pause_worker: false })
    const suggestion = page.getByRole('textbox', { name: '文字建议', exact: true })
    await suggestion.waitFor()
    assert.equal(await suggestion.inputValue(), '清瘦，利落短发')
    assert.equal(await appearance.inputValue(), '人工改写')
    await page.getByText('原输入已变化，建议仅供查看。').waitFor()
    assert.equal(await button('使用建议').isDisabled(), true)
    await appearance.fill(text)
    await send(controls, { subject: ['default', 'artist'] })
    await button('使用建议').click()
    await page.getByText('文字建议暂时无法读取，请在任务历史核实后再操作。').waitFor({ timeout: 5000 })
    assert.equal(await appearance.inputValue(), text)
    await send(controls, { subject: ['default', 'admin'] })
    await appearance.fill('人工改写')
    await verify?.()
    await button('放弃建议').click()
    assert.equal(await appearance.inputValue(), '人工改写')
    const row = await result(id)
    const task = (await send(api + '/api/v1/film/tasks')).items.find(item => item.task_id === id)
    assert.deepEqual([task.target_type, task.target_id, task.project_id], scope)
    assert.deepEqual(row.outputs, [])
    const stage = row.usage.stages.text_chat
    assert.deepEqual([stage.requests, stage.tools], [1, 0])
    return id
  }
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('林渡').click()
  await button('默认演员 · 未选角').click()
  await button('智能创建演员').click()
  const first = await optimize('利落短发', ['appearance_text', project.id, project.id])
  assert.deepEqual((await send(controls)).media_calls, [])
  await page.goto(origin + '/assets?tab=actor')
  await button('新建演员').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await send(controls, { pause_worker: true })
  const image = await send(studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates', { appearance: '独立长发候选' })
  await send(api + '/api/v1/llm/models/canvas-runtime-text/capability-verifications')
  const appearance = page.getByRole('textbox', { name: '外貌要求', exact: true })
  await appearance.fill('取消前短发')
  const submitted = page.waitForResponse(r => r.url().endsWith('/appearance-assistance') && r.request().method() === 'POST')
  await button('优化提示词').click()
  const cancelled = (await (await submitted).json()).data.task_id
  await appearance.fill('取消后手改')
  await send(api + '/api/v1/film/tasks/' + cancelled + '/cancel', { reason: '保留手改' })
  await page.getByText('任务已取消', { exact: true }).first().waitFor()
  assert.equal(await appearance.inputValue(), '取消后手改')
  assert.equal((await result(cancelled)).status, 'cancelled')
  assert.equal((await result(image.task_id)).cancel_requested, false)
  assert.equal((await send(controls)).calls.length, 1)
  const second = await optimize('清瘦，短发', ['library_appearance_text', 'default', null])
  await page.reload()
  for (const id of [first, second]) assert.equal((await result(id)).result.text, '清瘦，利落短发')
  assert.equal((await send(studio + '/entities/character/' + role.id)).default_actor_id, null)
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items, [])
  await page.waitForFunction(async url => (await (await fetch(url)).json()).data.status === 'succeeded',
    '/api/v1/film/tasks/' + image.task_id + '/result', { polling: 250 })
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls.map(c => c.messages.map(m => m.role)), [['system', 'user'], ['system', 'user']])
  assert.deepEqual(calls.map(c => c.messages[1].content), ['利落短发', '清瘦，短发'])
  assert.doesNotMatch(JSON.stringify(calls), /保密身份|独立长发候选|人工改写/)
  assert.equal(media_calls.length, 1)
  assert.match(media_calls[0].body.prompt, /独立长发候选/)
  assert.equal((await result(image.task_id)).status, 'succeeded')
  // 已有演员与角色定妆照只作为对照，不应被送入文字模型或被建议修改。
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '银色卷发' })
  const cast = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '巡夜人', default_actor_id: actor.id,
  })
  const character = studio + '/entities/character/' + cast.id
  const looks = character + '/looks'
  await page.setContent('<body style="background:cyan">工装</body>')
  const file = { name: 'look.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = await page.request.post(looks + '/uploads', { multipart: { file } })
  assert.ok(upload.ok(), await upload.text())
  const look = await send(looks + '/confirm-uploads', {
    name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT', actual_actor_id: actor.id }],
  })
  assert.equal(look.images.length, 1)
  const snapshot = () => Promise.all([actors + '/' + actor.id, character, looks].map(url => send(url)))
  const before = await snapshot()
  const unchanged = async () => assert.deepEqual(await snapshot(), before)
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('江涛').first().click()
  await button('试验外貌').click()
  const third = await optimize('短发，清瘦', ['appearance_text', project.id, project.id], unchanged)
  await unchanged()
  const after = await send(controls)
  assert.deepEqual(after.media_calls, media_calls)
  assert.equal(after.calls.length, 3)
  assert.deepEqual(after.calls[2].messages.slice(1), [{ role: 'user', content: '短发，清瘦' }])
  assert.doesNotMatch(JSON.stringify(after.calls[2]), /银色卷发|江涛|工装|巡夜人|image_url/)
  recordEvidence({ cancelled, first, second, third, image: image.task_id, look: look.id })
} finally {
  await cleanup()
}
