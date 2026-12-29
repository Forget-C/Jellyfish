import { verifySelectedOriginal } from './selectedOriginal.mjs'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { analyzeChapter } from './chapter-entry.mjs'
import assert from 'node:assert/strict'
import { shootDelivered } from './shootMixed.mjs'

export async function shootCopy(context, { path, send, click, batch, file, target, receipt, trial, image, url, id, before }) {
  const { page, read, list, studio, query, canvas } = context
  const endpoint = id => studio + '/generation-canvases/' + id
  const select = async (source, { data, file }, name) => {
    const document = structuredClone(source.document)
    const shot = document.cards.find(c => c.id === data.production.shot_card_id)
    const position = shot.production_positions.find(p => p.position_id === 'front')
    assert.ok(!position.selection)
    position.selection = { file_id: file, card_id: data.card_id, run_id: data.run_id, modality: 'video', position: 0 }
    const photo = document.cards.find(c => c.type === 'content.image')
    document.display_titles = { ...document.display_titles, ['card:' + photo.id]: name }
    const url = endpoint(source.id) + query
    await send(url, { request_id: crypto.randomUUID(), expected_revision: source.revision, document }, 'PUT')
    const saved = await read(url)
    assert.deepEqual(saved.document, document)
    return saved
  }
  let previous, first
  const originalPlan = { ...batch, first_delivery: receipt }
  if (context.resumeProduction) {
    previous = await shootDelivered(context)
    first = await select(canvas, previous, '原稿近景')
    const { resumeProduction } = await import('./resumeProduction.mjs')
    const resumed = await resumeProduction(context, { first, previous, send, click })
    originalPlan.additions = [resumed.extra]
    first = resumed.canvas
    previous = resumed.previous
    context = resumed.context
  }
  const script = structuredClone(batch.structured_script)
  script.scenes[0].items[0].text = '夜幕降临。'
  script.scenes.at(-1).items[0].text = '终场。'
  await send(path, { raw_text: '夜幕降临。终场。' }, 'PATCH')
  await page.goto(url)
  await page.getByRole('button', { name: /清晨 · 编辑章节/ }).click()
  await click('故事理解')
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api: context.api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok(), await (await saved).text())
  const traffic = await read(context.controls)
  context.verifyTraffic(traffic, ['analysis_calls'])
  assert.equal(traffic.analysis_calls.length, before.analysis_calls.length + 1)
  const tasksUrl = context.api + '/api/v1/film/tasks'
  const revised = await read(tasksUrl)
  const additions = context.taskIds(revised).filter(task => !context.taskIds(context.tasks).includes(task))
  assert.equal(additions.length, 1)
  console.log('换稿补查', additions, traffic.analysis_calls.at(-1))
  const originalTraffic = context.verifyTraffic
  context = { ...context, tasks: revised, verifyTraffic: (after, allowed = []) => {
    originalTraffic(after, [...allowed, 'analysis_calls'])
    assert.deepEqual(after.analysis_calls, traffic.analysis_calls)
  } }
  const latest = await send(path, { confirm_script_basis: true, structured_script: { scenes: script.scenes, objects: script.objects } }, 'PATCH')
  assert.equal(latest.structured_script.identity_basis.status, 'confirmed')
  assert.notEqual(latest.basis_version, batch.basis_version)
  assert.deepEqual(await read(target), originalPlan)
  assert.equal(latest.raw_text, '夜幕降临。终场。')
  assert.equal(batch.structured_script.scenes.at(-1).items[0].text, '敲门 20')
  assert.equal(latest.structured_script.scenes.at(-1).items[0].text, '终场。')
  assert.deepEqual((await read(studio + '/generation-canvases/' + trial.id + '/runtime' + query)).runs, [])
  if (context.resumeProduction) {
    assert.equal(first.source_changed, false)
    first = { ...first, source_changed: true }
    assert.deepEqual(await read(endpoint(first.id) + query), first)
  } else {
    previous = await shootDelivered(context)
    first = await select(canvas, previous, '原稿近景')
  }
  await page.goto(list)
  await click('复制方案 ' + batch.name)
  const dialog = page.getByRole('dialog', { name: '复制拍摄方案' })
  for (const label of ['改用当前正式剧本另建', '专业设计', '复用第 1 镜', '复用第 4 镜', /图片及外部位置/, /主拍法视频/])
    await dialog.getByLabel(label).check()
  const rejected = page.waitForResponse(r => r.url().includes('/copies?'))
  await click('核对镜头和素材')
  assert.equal((await rejected).status(), 409)
  await dialog.getByText(/请核对目标剧本条目/).waitFor({ timeout: 4000 })
  await dialog.getByLabel('复用第 1 镜').uncheck()
  await click('核对镜头和素材')
  await dialog.getByText('剧本条目和已选素材核对通过').waitFor({ timeout: 5000 })
  const opening = page.waitForRequest(r => r.url().endsWith('/editor') && r.postDataJSON()?.action === 'open')
  const saving = page.waitForResponse(r => r.url().endsWith('/copies'))
  await click('创建副本')
  const copy = (await (await saving).json()).data
  const copiedPath = path + '/shooting-plans/' + copy.id
  assert.equal(copy.basis_version, latest.basis_version)
  assert.deepEqual(copy.structured_script, latest.structured_script)
  assert.deepEqual(copy.shots.map(s => s.intent), ['留存8'])
  assert.deepEqual(copy.adopted_drafts, {})
  assert.deepEqual((await read(copiedPath + '/discard-preview')).plan.tasks, [])
  assert.deepEqual(copy.position_prompts ?? [], [])
  assert.deepEqual(copy.video_positions, batch.video_positions)
  const editor = await opening
  assert.ok(editor.url().endsWith('/shooting-plans/' + copy.id + '/editor'))
  // 等待编辑权实际生效，避免独立会话先于浏览器的 open 写入。
  const opened = await editor.response()
  assert.ok(opened?.ok())
  const edit_token = editor.postDataJSON().edit_token
  const shot_id = copy.shots[0].id
  const planned = await send(copiedPath, { name: copy.name, edit_token, basis_version: copy.basis_version, revision: copy.revision,
    write_prompt: { shot_id, approach_id: shot_id, purpose: 'segment', position_id: 'front', text: '进门挥手' } }, 'PUT')
  await send(copiedPath + '/editor', { edit_token, action: 'release' })
  await page.goto(list)
  await click(copy.name)
  await page.getByLabel('拟交付第 8 场', { exact: true }).check()
  const delivering = page.waitForResponse(r => r.url().includes('/first-delivery?'))
  await click('交付并打开新画布')
  const next = (await (await delivering).json()).data
  assert.deepEqual(next.added.map(r => r.scene_id), ['s8'])
  await page.waitForURL('**/canvases/' + next.canvas_id)
  assert.equal(new Set([trial.id, next.canvas_id, canvas.id]).size, 3)
  const other = await read(endpoint(next.canvas_id) + query)
  assert.equal(other.document.fixed_source.shooting_plan_id, copy.id)
  const tasks = await read(tasksUrl)
  assert.deepEqual(context.taskIds(tasks), [...context.taskIds(context.tasks), ...(context.resumeProduction ? [] : previous.data.task_ids)].sort())
  const originalBytes = await readFile(context.fixture.path)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128:r=10:d=5', '-c:v', 'libx264', context.fixture.path])
  const media = ['media_calls', 'video_posts', 'video_queries', 'video_downloads']
  const current = await shootDelivered({ ...context, previous, canvas: other, tasks,
    verifyTraffic: (after, allowed) => {
      context.verifyTraffic(after, allowed ?? media)
      if (!allowed) for (const key of media)
        assert.deepEqual(after[key], previous.after[key])
    } })
  assert.notEqual(current.data.run_id, previous.data.run_id)
  assert.notEqual(current.data.card_id, previous.data.card_id)
  assert.notEqual(current.file, previous.file)
  assert.deepEqual(await read(endpoint(canvas.id) + query), first)
  const second = await select(other, current, '新稿近景')
  for (const [saved, run] of [[first, previous], [second, current]]) {
    const url = endpoint(saved.id)
    await verifySelectedOriginal(context, saved.id, run.file)
    assert.deepEqual(await read(url + query), saved)
    assert.deepEqual((await read(url + '/runtime' + query)).runs, run.runs)
    assert.deepEqual(await read(url + '/run-receipt' + query, run.submitted), run.data)
  }
  assert.deepEqual(await (await page.request.get(studio + '/files/' + previous.file + '/download')).body(), originalBytes)
  const uses = await read(file)
  console.log('原件', file.split('/').at(-1), batch.basis_version, planned.basis_version)
  assert.deepEqual(uses.canvas_locations.map(r => r.canvas_id).sort(), [first.id, second.id].sort())
  assert.deepEqual(uses.plan_locations.map(r => r.plan_id).sort(), [batch.id, planned.id].sort())
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), Buffer.from(image, 'base64'))
  assert.deepEqual(await read(copiedPath), { ...planned, first_delivery: next })
  const chapter = await read(path)
  assert.equal(chapter.basis_version, latest.basis_version)
  assert.deepEqual(chapter.structured_script, latest.structured_script)
  assert.deepEqual(await read(target), originalPlan)
  const final = await read(context.controls)
  context.verifyTraffic(final, media)
  for (const key of media) assert.deepEqual(final[key], current.after[key])
  assert.deepEqual(context.taskIds(await read(tasksUrl)), [...context.taskIds(tasks), ...current.data.task_ids].sort())
  console.log(previous.file, current.file, planned.id, next, uses.canvas_locations)
}
