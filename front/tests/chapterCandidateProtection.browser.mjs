import { reviewReferences } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-protection-', port: 4723, apiPort: 8723, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const control = api + '/test/runtime-controls'
  const request = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const chapter = studio + '/chapters/protect'
  const text = '甲组。小张。乙组。老李。'
  await request(studio + '/chapters', { id: 'protect', project_id: project, index: 0, title: '候选保护', raw_text: text })
  const prepare = async edited => {
    const id = crypto.randomUUID()
    const path = chapter + '/storyboard-drafts/' + id
    const read = () => request(path + query)
    const until = async ready => {
      for (let i = 0; i < 100; i++) {
        const draft = await read()
        if (ready(draft)) return draft
        await delay(150)
      }
      assert.fail('等待对象提取超时')
    }
    const initial = await request(path + query, { revision: 0, stage: 'configure',
      scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: 6 } }, { id: 'b', title: '乙组', span: { start: 6, end: 12 } }],
      source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
    await request(path + '/object-batch' + query, { revision: initial.revision, request_id: crypto.randomUUID(),
      targets: { a: null, b: null } })
    await until(d => ['a', 'b'].every(key => d.object_task_statuses[key] === 'succeeded'))
    const review = await request(path + '/cross-scene-objects' + query)
    const changes = Object.fromEntries(review.items.map(row => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { selected: false, description: edited && row.scene_id === 'a' ? '手改衣着' : undefined } } }]))
    const saved = await request(path + '/candidate-edits' + query, { revision: review.revision, changes }, 'PUT')
    const open = step => page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=protect&draft=' + id + '&step=' + step)
    return { read, open, saved, until }
  }
  const split = await prepare(true)
  const plain = await prepare(false)
  const edited = await prepare(true)
  await request(chapter, { expected_basis_version: (await request(chapter)).basis_version, raw_text: text + '新版。' }, 'PATCH')
  const button = name => page.getByRole('button', { name, exact: true })
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const cancel = name => dialog(name).getByRole('button', { name: /取.*消/ }).last().click()
  const loss = /清除 1 场的未采用修改 · 甲组/
  const verify = async (name, expected) => {
    await dialog(name).waitFor()
    if (expected) await dialog(name).getByText(['更新对象', '批量提取对象'].includes(name)
      ? /无法匹配.*1 场.*甲组/ : loss).waitFor()
    else assert.equal(await dialog(name).getByText(/未采用修改/).count(), 0)
  }
  for (const draft of [plain, edited]) {
    const protectedDraft = draft === edited
    await draft.open('configure')
    await button('批量提取对象').click()
    await verify('批量提取对象', protectedDraft)
    assert.equal(await dialog('批量提取对象').getByRole('checkbox').count(), 0)
    await cancel('批量提取对象')
    if (protectedDraft) {
      for (const [action, title] of [['放弃剩余候选', '放弃剩余候选'], ['跳过对象参考', '跳过本场对象参考']]) {
        await page.getByRole('region', { name: '对象参考', exact: true }).getByRole('button', { name: '更多操作' }).click()
        await page.getByRole('menuitem', { name: action }).click()
        await verify(title, true)
        await cancel(title)
      }
      await button('重新提取').click()
      await verify('更新对象', true)
      await cancel('更新对象')
      assert.deepEqual((await draft.read()).candidate_edits, draft.saved.candidate_edits)
    }
    await reviewReferences(page)
    await button('放弃候选').click()
    if (protectedDraft) {
      await verify('放弃候选', true)
      await cancel('放弃候选')
      await button('更新对象').click()
      await verify('更新对象', true)
      await cancel('更新对象')
    } else await button('保存对象参考').waitFor()
    await draft.open('division')
    await button('改用最新原文').click()
    await verify('改用最新原文', protectedDraft)
    await cancel('改用最新原文')
    await button('场次 1 操作').click()
    await page.getByRole('menuitem', { name: '移除场次' }).click()
    await button('确认应用').click()
    await button('确认修改').click()
    await verify('离开划分', protectedDraft)
    await button('继续划分').click()
    assert.deepEqual((await draft.read()).candidate_edits, draft.saved.candidate_edits)
  }
  await split.open('division')
  await button('场次 2 操作').click()
  await page.getByRole('menuitem', { name: '移除场次' }).click()
  await button('确认应用').click()
  await button('确认修改').click()
  await verify('离开划分', false)
  await button('确认离开').click()
  await button('批量提取对象').waitFor()
  assert.deepEqual((await split.read()).candidate_edits, { a: split.saved.candidate_edits.a })
  await button('场次划分').click()
  await button('改用最新原文').click()
  await verify('改用最新原文', true)
  await button('确认切换并重新划分').click()
  await button('智能划分').first().waitFor()
  assert.deepEqual((await split.read()).candidate_edits, {})
  await edited.open('configure')
  await request(control, { fail_object_text: '甲组。小张。' })
  await button('批量提取对象').click()
  await button('重新提取（2 场）').click()
  const failed = await edited.until(d => d.object_task_statuses.a === 'failed' && d.object_task_ids.b !== edited.saved.object_task_ids.b &&
    d.object_task_statuses.b === 'succeeded')
  assert.deepEqual(failed.candidate_edits, { a: edited.saved.candidate_edits.a })
  await page.reload()
  await page.getByText('手改衣着', { exact: true }).waitFor()
  await request(control, { fail_object_text: '' })
  await button('重试提取').click()
  await verify('更新对象', true)
  await dialog('更新对象').getByRole('button', { name: '确认提取' }).click()
  const replaced = await edited.until(d => d.object_task_statuses.a === 'succeeded')
  assert.equal(replaced.candidate_edits.a.task_id, replaced.object_task_ids.a)
  assert.equal(Object.values(replaced.candidate_edits.a.items)[0].description, '手改衣着')
  await page.reload()
  await page.getByText('手改衣着', { exact: true }).waitFor()
  await button('批量提取对象').click()
  await verify('批量提取对象', true)
  await cancel('批量提取对象')
  assert.deepEqual((await plain.read()).candidate_edits, plain.saved.candidate_edits)
  console.log('Candidate protection passed')
} catch (error) {
  console.error(error, await page.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
