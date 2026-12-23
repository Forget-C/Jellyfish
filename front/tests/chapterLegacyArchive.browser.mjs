import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '林渡走来，他坐下。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'legacy-archive-', port: 16135, apiPort: 17135,
  env: { CANVAS_TEST_LEGACY_CHAPTERS: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({
    classifications: [{ excerpt: source, category: '剧情正文', keep: ['故事身份'] }],
  }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const chapter = studio + '/chapters/legacy'
  const other = chapter + '-analysis'
  const history = (path = chapter) => send(path + '/history')
  const button = name => page.getByRole('button', { name, exact: true })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  const open = async name => {
    await page.goto(origin + '/projects/' + project + '?tab=chapters')
    await page.getByRole('button', { name: name + ' · 编辑章节' }).click()
    await title.waitFor()
    assert.equal(await title.inputValue(), name)
  }
  const original = await send(chapter)
  assert.equal(original.project_id, project)
  assert.equal(original.summary, '渡口旧事')
  assert.equal(original.raw_text, source)
  assert.equal(original.condensed_text, '林渡落座。')
  assert.equal(original.source_explanations[0].text, '此处是回忆')
  assert.equal(original.understanding.identities[0].name, '林渡')
  assert.equal(original.manual_decisions[0].reason, '保留旧名')
  await open(original.title)
  await title.fill('渡口')
  await send(chapter + '/identity-preview', { title: '渡口' })
  assert.deepEqual(await history(), [])
  const patch = data => page.request.patch(chapter, { data: {
    expected_basis_version: original.basis_version, ...data,
  } })
  const same = await patch({ title: original.title, raw_text: source })
  assert.ok(same.ok(), await same.text())
  assert.deepEqual(await history(), [])
  assert.deepEqual(await send(chapter), original)
  assert.equal((await patch({ title: '冲突', expected_basis_version: 'obsolete' })).status(), 409)
  assert.equal((await patch({ title: '失败', restore_record_id: 999 })).status(), 404)
  assert.deepEqual(await history(), [])
  assert.deepEqual(await send(chapter), original)
  const save = async () => {
    const response = page.waitForResponse(r => r.url().endsWith('/chapters/legacy') && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.equal((await response).status(), 200)
    await page.getByText('已保存', { exact: true }).first().waitFor()
  }
  const content = ({ title, raw_text, condensed_text, source_explanations, understanding, manual_decisions }) =>
    ({ title, raw_text, condensed_text, source_explanations: source_explanations ?? [], understanding, manual_decisions })
  await save()
  const first = await history()
  assert.deepEqual(first.map(content), [{ ...content(original), title: '渡口' }, content(original)])
  assert.ok(first[0].id > first[1].id)
  await title.fill('新渡口')
  await save()
  const [latest, ...older] = await history()
  assert.deepEqual(older, first)
  assert.deepEqual(content(latest), { ...content(original), title: '新渡口' })
  const current = await send(chapter)
  assert.deepEqual(content(current), content(latest))
  assert.equal(current.summary, original.summary)
  assert.equal(current.project_id, project)

  assert.deepEqual(await history(other), [])
  const beforeAnalysis = await send(other)
  await open('旧雨夜')
  const submitted = page.waitForResponse(r => r.url().endsWith('/legacy-analysis/analysis/tasks'))
  await button('分析原文').click()
  const task = (await (await submitted).json()).data.task_id
  await page.getByText('理解尚未保存', { exact: true }).waitFor()
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/result')).status, 'succeeded')
  const calls = (await send(controls)).analysis_calls
  assert.equal(calls.length, 1)
  assert.ok(calls[0].includes(source))
  const analyzed = await send(other)
  assert.equal(analyzed.understanding_unsaved, true)
  assert.equal(analyzed.project_id, project)
  assert.deepEqual(analyzed.manual_decisions, [])
  assert.deepEqual(await history(other), [])
  const adopted = await page.request.patch(other, { data: { expected_basis_version: analyzed.basis_version } })
  assert.ok(adopted.ok(), await adopted.text())
  assert.deepEqual((await history(other)).map(content), [content(analyzed), content(beforeAnalysis)])
  assert.equal((await send(other)).understanding_unsaved, false)
} finally {
  await cleanup()
}
