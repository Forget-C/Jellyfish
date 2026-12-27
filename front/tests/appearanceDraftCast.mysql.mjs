// 样本 C：独立建档与未保存角色的待选人选。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t23-', port: 28323, apiPort: 29323,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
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
  const editor = page.getByRole('dialog', { name: '新建制作角色', exact: true })
  const prepare = async name => {
    await open()
    await field('名称').fill('林渡')
    const description = '未存秘密。外貌：清瘦，短发。'
    await field('角色设定').fill(description)
    await button('默认演员 · 未选角').click()
    await button('智能创建演员').click()
    assert.equal(await field('外貌要求').inputValue(), '清瘦，短发')
    const [photo] = await submit('清瘦，短发', [])
    await button('选用这张图片').click()
    await field('演员姓名').fill(name)
    const draft = page.getByRole('checkbox', { name: '将新演员设为待选人选' })
    await draft.waitFor({ timeout: 4000 })
    assert.equal(await draft.isChecked(), false)
    await draft.check()
    await button('创建并待选').click()
    await button('默认演员 · ' + name).waitFor({ timeout: 5000 })
    await editor.getByText(/^演员已独立保存/).waitFor({ timeout: 4000 })
    assert.equal(await field('角色设定').inputValue(), description)
    assert.equal(await field('名称').inputValue(), '林渡')
    const actors = (await list('actor')).filter(actor => actor.name === name)
    assert.equal(actors.length, 1)
    const path = entities + 'actor/' + actors[0].id
    assert.deepEqual((await send(path + '/removal')).roles, [])
    assert.deepEqual((await send(path + '/images')).items.filter(item => item.file_id).map(item => item.file_id), [photo.file])
    return { path, actor: actors[0].id, photo }
  }
  const writes = []
  page.on('request', request => {
    if (request.url().endsWith('/actor/image-source') || request.url().endsWith('/default-actor')) writes.push(request.postDataJSON())
  })
  const save = async status => {
    const pending = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
    await button('创建并选用').click()
    const response = await pending
    assert.equal(response.status(), status, await response.text())
    return response.request().postDataJSON()
  }
  const first = await prepare('江涛')
  const download = async () => {
    const response = await page.request.get(studio + '/files/' + first.photo.file + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  const original = await download()
  assert.deepEqual(await list('character'), [])
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  await page.getByText('项目演员已生效，放弃未保存的修改不会撤销这些操作。').waitFor({ timeout: 4000 })
  await button('放弃修改并离开').click()
  await editor.waitFor({ state: 'hidden' })
  assert.deepEqual(await list('character'), [])
  assert.equal((await send(first.path)).name, '江涛')
  assert.deepEqual((await send(first.path + '/removal')).roles, [])
  assert.deepEqual(await download(), original)
  assert.deepEqual((await send(first.path + '/images')).items.filter(row => row.file_id).map(row => row.file_id), [first.photo.file])
  assert.doesNotMatch(JSON.stringify(await send(first.path)), /未存秘密/)
  const second = await prepare('江山')
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['create'] })
  const failed = await save(403)
  await editor.getByText(/^演员已独立保存/).waitFor()
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await list('character'), [])
  assert.deepEqual((await send(second.path + '/removal')).roles, [])
  const saved = await save(201)
  assert.deepEqual(saved, failed)
  assert.equal(saved.default_actor_id, second.actor)
  const role = entities + 'character/' + saved.id
  assert.equal((await send(role)).default_actor_id, second.actor)
  assert.deepEqual((await send(second.path + '/removal')).roles, ['林渡'])
  for (const item of [first, second]) {
    assert.deepEqual((await send(item.path + '/images')).items.filter(row => row.file_id).map(row => row.file_id), [item.photo.file])
  }
  const third = await prepare('张晨')
  await field('名称').fill('青年林渡')
  const removal = await send(third.path + '/removal')
  const deleted = await page.request.delete(third.path + '?review=' + removal.review)
  assert.ok(deleted.ok(), await deleted.text())
  const replacement = await send(entities + 'actor', { id: crypto.randomUUID(), project_id: project.id, name: '张晨' })
  const stale = await save(422)
  assert.equal(stale.default_actor_id, third.actor)
  await page.getByText('请选择有效的本项目演员').waitFor({ timeout: 4000 })
  assert.deepEqual((await list('character')).map(item => item.id), [saved.id])
  assert.deepEqual((await send(entities + 'actor/' + replacement.id + '/removal')).roles, [])
  assert.deepEqual(writes.map(write => write.name), ['江涛', '江山', '张晨'])
  await open()
  await button('恢复本机草稿').click({ timeout: 5000 })
  await page.getByText('原待选演员已不可用，请重新选择').waitFor({ timeout: 5000 })
  await button('默认演员 · 未选角').waitFor()
  assert.equal(await field('名称').inputValue(), '青年林渡')
  assert.equal(await button('创建并选用').count(), 0)
  await assignActor(send, role, null)
  const replay = await page.request.post(entities + 'character', { data: saved })
  assert.equal(replay.status(), 201, await replay.text())
  assert.equal((await send(role)).default_actor_id, null)
  assert.deepEqual((await send(second.path + '/removal')).roles, [])
  assert.deepEqual((await list('character')).map(item => item.id), [saved.id])
  const { media_calls, calls } = await send(controls)
  assert.equal(media_calls.length, 3)
  for (const call of media_calls) {
    assert.match(call.body.prompt, /清瘦，短发/)
    assert.doesNotMatch(call.body.prompt, /未存秘密/)
  }
  assert.deepEqual(calls, [])
  recordEvidence({ project: project.id, first, second, third, role: saved.id, images: media_calls.length, calls })
} finally {
  await cleanup()
}
