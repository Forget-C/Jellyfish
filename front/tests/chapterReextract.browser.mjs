import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reextract-', port: 4719, apiPort: 8719, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project', chapter = 'reextract', id = crypto.randomUUID()
  const text = '甲组。小张。老李。阿霞。'
  const path = studio + '/chapters/' + chapter + '/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const control = api + '/test/runtime-controls'
  const objects = path + '/objects' + query + '&scene_id=group'
  const cross = path + '/cross-scene-objects' + query
  const button = name => page.getByRole('button', { name, exact: true })
  const check = name => page.getByRole('checkbox', { name, exact: true })
  const edit = button('核对生成依据')
  const update = button('更新对象')
  const adopt = button('确认采用')
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = (url, body, method = 'POST') => page.request.fetch(url, {
    method, data: body, headers: windowId ? { 'X-Storyboard-Window': windowId } : {},
  })
  const request = async (url, body, method = body ? 'POST' : 'GET') => {
    const response = await send(url, body, method)
    assert.ok(response.ok(), await response.text())
    const result = await response.json()
    return url === control ? result : result.data
  }
  const until = async (url, ready) => {
    for (let i = 0; i < 120; i++) {
      const data = await request(url)
      if (ready(data)) return data
      await delay(150)
    }
    assert.fail('等待任务超时 ' + url)
  }
  await request(studio + '/chapters', { id: chapter, project_id: project, index: 0, title: '合影', raw_text: text })
  await request(path + query, { revision: 0, name: '重提', stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'group', title: '甲组', span: { start: 0, end: text.length } }] }, 'PUT')
  await request(control, { group_members: ['小张', '老李'] })
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + id)
  await edit.click()
  await button('提取对象').click()
  await check('老李').uncheck()
  await page.getByLabel('小张的项目参考').click()
  await page.getByText('已有角色', { exact: true }).click()
  await adopt.click()
  await edit.waitFor()
  const first = await request(objects)
  const [old] = first.candidates
  const decision = (revision, candidate, task_id) => ({ revision,
    decisions: { [candidate.id]: { task_id, story_id: candidate.id } } })
  const hold = async () => {
    await request(control, { hold_reference_update: true, group_members: ['小张', '阿霞'] })
    await update.click()
    await until(control, data => data.group_waiting)
    await button('提取中').waitFor()
    const current = await request(objects)
    assert.deepEqual(current.candidates, [old])
    assert.equal(current.candidate_task_id, first.task_id)
    assert.notEqual(current.task_id, first.task_id)
    assert.ok(await check('老李').isDisabled())
    return current.task_id
  }
  await edit.click()
  await hold()
  const before = await request(path + query)
  const stale = decision(before.revision, old, first.task_id)
  assert.equal((await send(cross, stale)).status(), 409)
  assert.equal((await send(path + '/context' + query, { revision: before.revision, scene_id: 'group',
    object_action: 'adopt', object_task: first.task_id, choices: { [old.id]: null } }, 'PUT')).status(), 409)
  await button('改选已采用参考').click()
  await page.getByLabel('小张的项目参考').click()
  await page.getByText('换装参考', { exact: true }).click()
  await request(control, { fail_object_text: text, hold_reference_update: false })
  await until(objects, data => data.status === 'failed')
  await update.waitFor()
  await adopt.click()
  await edit.waitFor()
  const edited = await request(path + query)
  assert.equal(edited.contexts.group.objects[0].image_file_id, 'costume-image')
  await edit.click()
  await adopt.waitFor()
  assert.ok(await check('老李').isChecked())
  await button('返回分镜配置').click()
  await button('生成分镜（1 场）').click()
  const generated = await until(path + query, data => data.runs[0]?.status === 'succeeded')
  await button('分镜配置').click()
  await edit.click()
  await request(control, { fail_object_text: '' })
  const cancelled = await hold()
  const response = page.waitForResponse(r => r.url().includes('/' + cancelled + '/cancel'))
  await button('取消提取').click()
  assert.ok((await response).ok())
  await request(control, { hold_reference_update: false })
  await until(control, data => !data.group_waiting)
  const restored = await until(objects, data => data.status === 'cancelled')
  assert.equal(restored.candidate_task_id, first.task_id)
  await adopt.waitFor()
  assert.ok(await check('老李').isChecked())
  const success = await hold()
  await request(control, { hold_reference_update: false })
  const latest = await until(objects, data => data.status === 'succeeded' && data.task_id === success)
  await check('阿霞').waitFor()
  assert.equal(await check('老李').count(), 0)
  assert.ok(!await check('小张').isChecked())
  const current = await request(path + query)
  assert.deepEqual(current.contexts.group.objects, edited.contexts.group.objects)
  assert.equal(current.runs[0].task_id, generated.runs[0].task_id)
  assert.equal((await send(cross, decision(current.revision, old, first.task_id))).status(), 409)
  const body = decision(current.revision, latest.candidates.find(item => item.name === '阿霞'), success)
  const results = await Promise.all([send(cross, body), send(cross, body)])
  assert.deepEqual(results.map(result => result.status()).sort(), [200, 409])
  const saved = (await request(path + query)).contexts.group.objects
  assert.deepEqual(saved.map(item => item.name), ['小张', '阿霞'])
  assert.deepEqual(saved[0], edited.contexts.group.objects[0])
  await page.reload()
  await button('放弃候选').click()
  await button('保存生成依据').click()
  await edit.waitFor()
  await request(control, { fail_object_text: text })
  await edit.click()
  await update.click()
  const discarded = await until(objects, data => data.status === 'failed')
  assert.deepEqual(discarded.candidates, [])
  assert.deepEqual((await request(path + query)).contexts.group.objects, saved)
  console.log('Chapter re-extraction passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
