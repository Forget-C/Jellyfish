// 样本 C：从选角使用已存和未保存的角色要求，生成独立项目候选。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t07-', port: 28307, apiPort: 29307,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  let page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const entities = studio + '/entities/'
  const role = await send(entities + 'character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '保密身份：工程师。外貌：短发，清瘦。服装：长大衣。',
  })
  const roles = origin + '/projects/' + project.id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  const trial = async () => {
    await button('默认演员 · 未选角').click()
    await button('智能创建演员').click({ timeout: 4000 })
    await page.getByText(/潮汐.*候选.*1 张辨识图/).waitFor()
  }
  await page.goto(roles)
  await button('林渡').click()
  await trial()
  const appearance = () => page.getByRole('textbox', { name: '外貌要求', exact: true })
  assert.equal(await appearance().inputValue(), '短发，清瘦')
  const tasks = api + '/api/v1/film/tasks'
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const entity = entities + 'character/' + role.id
  const submit = async (text, source) => {
    await appearance().fill(text)
    const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await button('生成候选').click()
    const response = await pending
    assert.equal(response.status(), 201, await response.text())
    const { appearance: submitted, source_character_id: sourceId } = response.request().postDataJSON()
    assert.deepEqual([submitted, sourceId], [text, source])
    await page.getByText('已归档，待采用', { exact: true }).waitFor()
    const { data: { task_id } } = await response.json()
    const result = await send(tasks + '/' + task_id + '/result')
    assert.equal(result.metadata.appearance_candidate.appearance, text)
    assert.equal(result.metadata.appearance_candidate.source_character_id ?? undefined, source)
    assert.equal(result.initiator_user_id, 'admin')
    assert.equal(result.status, 'succeeded')
    const file = result.outputs[0].file_id
    const detail = await send(studio + '/files/' + file)
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.equal(detail.usage_status, 'history')
    assert.deepEqual(detail.asset_locations, [])
    assert.equal((await send(entity)).description, role.description)
    assert.equal((await send(entity)).default_actor_id, null)
    assert.deepEqual((await send(entity + '/images')).items, [])
    assert.deepEqual((await send(entities + 'actor?project_id=' + project.id)).items, [])
    assert.deepEqual((await send(entities + 'character?project_id=' + project.id)).items.map(item => item.id), [role.id])
    return { task_id, file, text }
  }
  const saved = await submit('短发，眉尾有痣', role.id)
  const sourceLink = () => page.getByRole('link', { name: '来源角色 · 林渡' })
  assert.equal(await sourceLink().getAttribute('href'), '/projects/' + project.id + '/roles/' + role.id + '/edit')
  // Popup shares the isolated backend configured by browser-runtime for the initial page.
  await page.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const opened = page.waitForEvent('popup')
  await sourceLink().click()
  const source = await opened
  const read = source.getByRole('textbox', { name: '角色设定', exact: true })
  await source.getByRole('button', { name: '默认演员 · 未选角', exact: true }).waitFor()
  assert.equal(await read.inputValue(), role.description)
  await source.close()
  const reopen = async url => {
    await page.context().close()
    page = await device({ viewport: { width: 1440, height: 900 } })
    track(page)
    await page.goto(url)
  }
  await reopen(roles)
  await button('新建制作角色').first().click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  const description = page.getByRole('textbox', { name: '角色设定', exact: true })
  await description.fill('未存秘密。外貌：长发。左脸有痣。')
  await trial()
  assert.equal(await appearance().inputValue(), '长发')
  await appearance().clear()
  await page.getByText('选取角色设定片段').click()
  await button('左脸有痣').click()
  assert.equal(await appearance().inputValue(), '左脸有痣')
  const draft = await submit('左脸有痣')
  await page.getByRole('dialog', { name: '智能创建', exact: true }).getByRole('button', { name: '返回' }).click()
  assert.equal(await description.inputValue(), '未存秘密。外貌：长发。左脸有痣。')
  const review = (await send(entity + '/removal')).review
  const deletion = await page.request.delete(entity + '?review=' + review)
  assert.ok(deletion.ok(), await deletion.text())
  const rows = (await send(tasks + '?project_id=' + project.id)).items
  assert.deepEqual(rows.map(row => row.task_id).sort(), [saved.task_id, draft.task_id].sort())
  for (const row of rows) assert.deepEqual([row.target_type, row.target_id], ['appearance_candidate', project.id])
  for (const item of [saved, draft]) {
    await reopen(origin + '/projects/' + project.id + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
    await button('找回已提交的候选').click()
    await page.getByRole('button').filter({ hasText: item.task_id }).click()
    await page.getByText('已归档，待采用', { exact: true }).waitFor()
    assert.equal(await appearance().inputValue(), item.text)
    assert.ok((await page.getByRole('img', { name: '外貌候选', exact: true }).getAttribute('src')).includes(item.file))
    assert.equal((await page.request.get(studio + '/files/' + item.file + '/download')).status(), 200)
    assert.equal(await sourceLink().count(), 0)
    if (item === saved) await page.getByText('来源角色已不可用').waitFor({ timeout: 4000 })
  }
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '另一项目', style: '真人都市' })
  const foreign = await send(entities + 'character', { id: crypto.randomUUID(), project_id: other.id, name: '林渡' })
  const data = { appearance: '长发', source_character_id: foreign.id }
  assert.equal((await page.request.post(endpoint, { data })).status(), 404)
  assert.equal((await page.request.post(endpoint, { data: { ...data, source_character_id: role.id } })).status(), 404)
  assert.equal((await page.request.post(studio + '/generation-tasks/library/appearance-candidates', { data })).status(), 422)
  await send(controls, { subject: ['default', 'admin'], denied_projects: [other.id] })
  assert.equal((await page.request.post(endpoint.replace(project.id, other.id), { data })).status(), 403)
  await send(controls, { subject: ['default', 'admin'], denied_projects: [project.id] })
  assert.equal((await page.request.post(endpoint, { data: { appearance: '短发', file_id: saved.file } })).status(), 422)
  assert.equal((await page.request.post(endpoint.replace(project.id, other.id), { data: { ...data, file_id: saved.file } })).status(), 422)
  await send(controls, { subject: ['default', 'admin'] })
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(call => call.body.prompt), [defaultPrompt(saved.text), defaultPrompt(draft.text)])
  recordEvidence({ project: project.id, role: role.id, saved, draft, media: media_calls.map(call => call.body), calls })
} finally {
  await cleanup()
}
