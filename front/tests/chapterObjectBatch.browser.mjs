import { objectMenu, reviewReferences } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-object-batch-', port: 4721, apiPort: 8721, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const control = api + '/test/runtime-controls'
  const request = async (url, body, method = body ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data: body })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const names = ['一', '二', '三', '四', '失败', '失败', '等待', '待核对', '已采用甲', '已采用乙', '跳过', '未选']
  let text = ''
  const scenes = names.map((name, index) => {
    const start = text.length
    text += '甲组。' + name + '。'
    return { id: 's' + index, title: '场景' + index, selected: index < 10, span: { start, end: text.length } }
  })
  await request(studio + '/chapters', { id: 'batch', project_id: project, index: 0, title: '批量', raw_text: text })
  const prepareMixed = async () => {
    const id = crypto.randomUUID()
    const path = studio + '/chapters/batch/storyboard-drafts/' + id
    const until = async ready => {
      for (let i = 0; i < 120; i++) {
        const draft = await request(path + query)
        if (ready(draft)) return draft
        await delay(150)
      }
      assert.fail('等待对象提取超时')
    }
    const seed = (revision, targets) => request(path + '/object-batch' + query, { revision, request_id: crypto.randomUUID(), targets })
    const initial = await request(path + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
    await request(control, { fail_object_text: '甲组。失败。' })
    await seed(initial.revision, { s4: null, s5: null, s7: null, s8: null, s9: null })
    await until(d => ['s4', 's5'].every(key => d.object_task_statuses[key] === 'failed') &&
      ['s7', 's8', 's9'].every(key => d.object_task_statuses[key] === 'succeeded'))
    const cross = path + '/cross-scene-objects' + query
    const review = await request(cross)
    const adopted = await request(cross, { revision: review.revision, decisions: Object.fromEntries(
      review.items.filter(row => row.scene_id !== 's7').map(row => [row.candidate.id, { task_id: row.task_id, story_id: row.candidate.id }])) })
    const skipped = await request(path + '/context' + query,
      { revision: adopted.revision, scene_id: 's10', object_action: 'skip' }, 'PUT')
    await request(control, { fail_object_text: '', hold_reference_update: true })
    const before = await seed(skipped.revision, { s6: null })
    await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=batch&draft=' + id + '&step=configure')
    return { path, until, before }
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const batch = button('批量提取对象')
  const dialog = page.getByRole('dialog', { name: '批量提取对象' })
  const mixed = await prepareMixed()
  await batch.click()
  await button('提取所选（6 场）').waitFor()
  assert.equal(await dialog.getByRole('checkbox').count(), 0)
  await dialog.getByRole('radio', { name: '重新提取全部可执行场次' }).check()
  await button('重新提取（9 场）').click()
  const all = await mixed.until(d => d.object_task_ids.s0)
  assert.deepEqual(Object.keys(all.object_task_ids).filter(key => all.object_task_ids[key] !== mixed.before.object_task_ids[key]).sort(),
    ['s0', 's1', 's2', 's3', 's4', 's5', 's7', 's8', 's9'])
  await request(control, { hold_reference_update: false })
  await mixed.until(d => Object.values(d.object_task_statuses).every(status => status === 'succeeded'))
  await button('查看场次 · 场景10').click()
  await reviewReferences(page)
  await button('提取对象').click()
  await button('批量确认').click()
  await button('确认（1）').click()
  await objectMenu(page).waitFor()
  assert.equal((await request(mixed.path + query)).contexts.s10.skipped_objects, false)

  const { path, until, before } = await prepareMixed()
  await page.getByRole('checkbox', { name: '场景10', exact: true }).click()
  await page.getByText('已选 11/12', { exact: true }).waitFor()
  await batch.click()
  await dialog.waitFor()
  const include = dialog.getByRole('checkbox', { name: '包含已跳过对象参考的 1 场' })
  assert.equal(await dialog.getByRole('checkbox').count(), 1)
  await button('提取所选（6 场）').waitFor()
  await include.check()
  await button('提取所选（7 场）').waitFor()
  await include.uncheck()
  await dialog.getByText('查看场次明细').click()
  await dialog.getByText(/提取失败 · 场景4、场景5/).waitFor()
  await dialog.getByRole('radio', { name: '重新提取全部可执行场次' }).check()
  await button('重新提取（9 场）').waitFor()
  await include.check()
  await button('重新提取（10 场）').waitFor()
  await page.context().setOffline(true)
  try {
    await button('重新提取（10 场）').click()
    await dialog.getByRole('alert').waitFor()
  } finally { await page.context().setOffline(false) }
  assert.ok(await include.isChecked())
  assert.ok(await dialog.getByRole('radio', { name: '重新提取全部可执行场次' }).isChecked())
  await include.uncheck()
  await dialog.getByRole('radio', { name: '仅提取未完成场次' }).check()
  await button('提取所选（6 场）').click()
  const after = await until(d => d.object_task_ids.s0)
  assert.deepEqual(Object.keys(after.object_task_ids).filter(key => after.object_task_ids[key] !== before.object_task_ids[key]).sort(),
    ['s0', 's1', 's2', 's3', 's4', 's5'])
  await request(control, { hold_reference_update: false })
  const ready = await until(d => Object.values(d.object_task_statuses).every(status => status === 'succeeded'))
  await page.getByRole('navigation', { name: '场次范围' }).getByText('提取中').first().waitFor({ state: 'hidden' })
  await batch.click()
  await button('重新提取（10 场）').waitFor()
  assert.equal(await dialog.getByRole('radio').count(), 0)
  await include.check()
  await request(control, { hold_reference_update: true })
  const submissions = []
  page.on('request', req => { if (req.url().includes('/object-batch?')) submissions.push(req.postDataJSON()) })
  await button('重新提取（11 场）').evaluate(node => { node.click(); node.click() })
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await batch.isDisabled())
  assert.equal(submissions.length, 1)
  await request(control, { hold_reference_update: false })
  const repeated = await until(d => d.object_task_ids.s10 && Object.values(d.object_task_statuses).every(status => status === 'succeeded'))
  assert.equal(Object.keys(repeated.object_task_ids).length, 11)
  assert.ok(scenes.slice(0, 11).every(scene => repeated.object_task_ids[scene.id] !== ready.object_task_ids[scene.id]))
  assert.equal(repeated.object_task_ids.s11, undefined)
  assert.deepEqual(repeated.contexts.s8.objects, ready.contexts.s8.objects)
  await button('查看场次 · 场景10').click()
  await reviewReferences(page)
  await button('批量确认').click()
  await button('确认（1）').click()
  await objectMenu(page).waitFor()
  assert.equal((await request(path + query)).contexts.s10.skipped_objects, false)
  console.log('Chapter object batch passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
