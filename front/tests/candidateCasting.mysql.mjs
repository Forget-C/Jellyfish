// 从未存角色生成两批候选，跨浏览器找回并只建档。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t08-', port: 25082, apiPort: 25083,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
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
  await trial()
  await field('本次建议').fill('临时试银发')
  const [first] = await submit('短发，眉尾有痣', [])
  await button('继续调整').click()
  const [second] = await submit('长发', [])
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
  const pending = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await button('确认创建演员').click()
  const response = await pending
  assert.equal(response.status(), 201, await response.text())
  await button('默认演员 · 未选角').waitFor({ timeout: 5000 })
  const actors = await list('actor')
  assert.equal(actors.length, 1)
  const [actor] = actors
  assert.equal(actor.name, '江涛')
  const path = entities + 'actor/' + actor.id
  assert.equal((await send(path)).supplementary_info || '', '')
  assert.deepEqual((await send(path + '/images')).items.map(item => item.file_id), [first.file])
  assert.deepEqual((await send(path + '/removal')).roles, [])
  assert.deepEqual(await list('character'), [])
  const { status } = await recover()
  await status(first.task).getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  await button('第 2 批 · 1 张').click()
  await status(second.task).getByText('已归档，待采用').waitFor({ timeout: 5000 })
  assert.equal((await send(tasks + '/' + second.task + '/result')).outputs[0].file_id, second.file)
  assert.deepEqual((await send(studio + '/files/' + second.file)).asset_locations, [])
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(media_calls.map(call => call.body.prompt), [defaultPrompt('短发，眉尾有痣') + '\n本次建议：临时试银发', defaultPrompt('长发')])
  assert.deepEqual(calls, [])
  recordEvidence({ project: project.id, actor: actor.id, first, second, media: media_calls.map(call => call.body), calls })
} finally {
  await cleanup()
}
