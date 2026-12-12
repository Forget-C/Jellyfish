import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-chapter-canvas-')
const context = process.env.CANVAS_TEST_CONTEXT !== '0'
const api = 'http://127.0.0.1:8598'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_TEST_CONTEXT: context ? '1' : '0', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8598' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited: ' + output)
    try { if ((await fetch(`${api}/health`)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4598, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  let editorWindow
  page.on('request', request => { editorWindow = request.headers()['x-storyboard-window'] || editorWindow })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const request = async (url, method = 'GET', body) => {
    const headers = { 'Content-Type': 'application/json' }
    if (editorWindow && (method === 'POST' || method === 'PUT' && body?.revision > 0) && url.includes('/storyboard-drafts/')) {
      headers['X-Storyboard-Window'] = editorWindow
    }
    const response = await fetch(url, { method, headers, body: body && JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const origin = 'http://127.0.0.1:4598'
  const query = '?project_id=canvas-project'
  const controls = api + '/test/runtime-controls'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '转身。起身。穿衣。站定。'
  await request(chapters, 'POST', { id: 'queue', project_id: 'canvas-project', title: '改稿', index: 1, raw_text: raw })
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))).toString('hex')
  const scenes = ['第一场', '第二场', '第三场', '第四场'].map((title, i) => ({
    id: String(i + 1), title, span: { start: i * 3, end: i * 3 + 3 }, predecessor_id: i === 2 ? '2' : null,
  }))
  const create = async () => {
    const id = crypto.randomUUID()
    const path = chapters + '/queue/storyboard-drafts/' + id
    await request(path + query, 'PUT', { revision: 0, stage: 'configure', scenes, source_version })
    return { id, path }
  }
  const { id, path } = await create()
  const read = () => request(path + query)
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + id)
  const modelButton = (scene, model, origin) => button('改选 · ' + scene + ' · ' + model + ' · ' + origin)
  const modelPicker = page.getByRole('dialog', { name: '改选目标视频模型' })
  const applyModel = async dialog => {
    await dialog.getByRole('button', { name: '确认应用' }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await modelButton('第二场', '仅分镜设计', '初始预选').click()
  await modelPicker.getByRole('button', { name: '仅生成分镜设计' }).click()
  await applyModel(modelPicker)
  await modelButton('第二场', '仅分镜设计', '单独设置').waitFor()
  assert.equal((await read()).contexts['2'].individual_model, true)
  const chooseVideo = async dialog => {
    await dialog.getByLabel('视频模型', { exact: true }).click()
    await page.getByText('viduq2', { exact: true }).last().click()
  }
  await button('更换模型').click()
  await chooseVideo(modelPicker)
  await applyModel(modelPicker)
  await modelButton('第一场', 'viduq2', '单独设置').waitFor()
  const fourth = page.getByRole('checkbox', { name: '第四场', exact: true })
  await fourth.click()
  await page.getByText('已选 3/4').waitFor()
  const batch = page.getByRole('dialog', { name: '应用到所选场次' })
  await button('目标视频模型').click()
  assert.ok(await batch.getByRole('radio', { name: '仅未单独设置（1 场）' }).isChecked())
  await batch.getByRole('radio', { name: '覆盖全部所选（3 场）' }).waitFor()
  await chooseVideo(batch)
  await applyModel(batch)
  await modelButton('第三场', 'viduq2', '批量设置').waitFor()
  await modelButton('第二场', '仅分镜设计', '单独设置').waitFor()
  const mixed = await read()
  assert.equal(mixed.contexts['1'].individual_model, true)
  assert.equal(mixed.contexts['2'].model_id, null)
  assert.equal(mixed.contexts['3'].model_id, 'story-video-model')
  assert.equal(mixed.contexts['4']?.model_id ?? null, null)
  await button('目标视频模型').click()
  await batch.getByText('覆盖全部所选（3 场）').click()
  await batch.getByRole('button', { name: '仅生成分镜设计' }).click()
  await applyModel(batch)
  for (const title of ['第一场', '第二场', '第三场']) await modelButton(title, '仅分镜设计', '批量设置').waitFor()
  await modelButton('第四场', '仅分镜设计', '初始预选').waitFor()
  await fourth.click()
  await button('生成分镜（4 场）').click()
  await page.getByText('4/4', { exact: true }).waitFor()
  const prior = await read()
  const priorTasks = prior.runs.map(run => run.task_id)
  await button('分镜配置').click()
  await modelButton('第二场', '仅分镜设计', '批量设置').click()
  await applyModel(modelPicker)
  await modelButton('第二场', '仅分镜设计', '单独设置').waitFor()
  assert.deepEqual((await read()).runs.map(run => run.task_id), priorTasks)
  const toggle = page.getByRole('checkbox', { name: '第二场', exact: true })
  await toggle.click()
  await page.getByText('已选 3/4').waitFor()
  assert.deepEqual((await read()).runs.map(run => run.scene_id), ['1', '4'])
  await toggle.click()
  await page.getByText('已选 4/4').waitFor()
  assert.deepEqual((await read()).runs.map(run => run.task_id), priorTasks)
  await button('查看场次 · 第二场').click()
  const editNote = button('编辑本场补充')
  const note = page.getByRole('textbox', { name: '本场补充', exact: true })
  const saveNote = button('保存本场补充')
  await editNote.press('Enter')
  await note.fill('改成低机位')
  await page.screenshot({ path: join(output, 'scene-note-desktop.png') })
  assert.deepEqual((await read()).runs.map(run => run.task_id), priorTasks)
  await saveNote.click()
  const modal = page.getByRole('dialog', { name: '核对改稿影响' })
  await modal.getByText('直接影响 · 第二场').waitFor()
  await modal.getByText('依赖后场 · 第三场').waitFor()
  await modal.getByText('保留成果 · 第一场、第四场').waitFor()
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await modal.waitFor({ state: 'hidden' })
  assert.deepEqual((await read()).runs.map(run => run.task_id), priorTasks)
  assert.equal(await note.inputValue(), '改成低机位')
  await saveNote.click()
  await modal.getByRole('button', { name: '确认改稿' }).click()
  await page.getByText('依据已变化，请重新生成').waitFor()
  const after = await read()
  assert.deepEqual(after.runs.map(run => run.task_id), [priorTasks[0], priorTasks[3]])
  assert.deepEqual(after.stale_scene_ids.sort(), ['2', '3'])
  assert.equal(after.contexts['2'].note, '改成低机位')
  assert.ok(after.contexts['2'].individual_model)
  assert.deepEqual(after.scenes, prior.scenes)
  await page.reload()
  await page.getByText('改成低机位', { exact: true }).waitFor()
  await editNote.click()
  await note.fill('放弃的修改')
  await button('取消本场补充').click()
  await editNote.and(page.locator(':focus')).waitFor()
  await page.getByText('改成低机位', { exact: true }).waitFor()
  await page.getByText('旧镜头 · 仅供对照').waitFor()
  await button('分镜生成').click()
  await page.reload()
  await page.getByText('2/4', { exact: true }).waitFor()
  await request(controls, 'POST', { storyboard_review_release: 0 })
  const queued = await create()
  const readQueue = () => request(queued.path + query)
  const running = await request(queued.path + '/generate' + query, 'POST', {
    revision: (await readQueue()).revision, request_id: crypto.randomUUID(),
  })
  assert.deepEqual(running.waiting_scene_ids, ['3'])
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + queued.id)
  await button('分镜配置').click()
  await modelButton('第二场', '仅分镜设计', '初始预选').click()
  await applyModel(modelPicker)
  await button('查看场次 · 第二场').click()
  await editNote.click()
  await note.fill('   ')
  await saveNote.click()
  await editNote.waitFor()
  const marked = await readQueue()
  assert.deepEqual(marked.waiting_scene_ids, ['3'])
  assert.deepEqual(marked.runs.map(run => run.task_id), running.runs.map(run => run.task_id))
  await modelButton('第二场', '仅分镜设计', '单独设置').click()
  await chooseVideo(modelPicker)
  const apply = modelPicker.getByRole('button', { name: '确认应用' })
  await apply.click()
  await modal.getByText('直接影响 · 第二场').waitFor()
  await modal.getByText('依赖后场 · 第三场').waitFor()
  await modal.getByText('保留成果 · 第一场、第四场').waitFor()
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await modal.waitFor({ state: 'hidden' })
  assert.equal((await readQueue()).revision, marked.revision)
  await apply.click()
  await modal.getByRole('button', { name: '确认改稿' }).click()
  await modelPicker.waitFor({ state: 'hidden' })
  const revised = await readQueue()
  assert.deepEqual(revised.waiting_scene_ids, [])
  assert.deepEqual(revised.runs.map(run => run.task_id), running.runs.filter(run => run.scene_id !== '2').map(run => run.task_id))

  const { path: race } = await create()
  const revision = (await request(race + query)).revision
  const old = await request(race + '/generate' + query, 'POST', { revision, request_id: crypto.randomUUID() })
  await request(race + '/context' + query, 'PUT', { revision, scene_id: '2', scope: 'note', note: '换机位' })
  await request(controls, 'POST', { storyboard_review_release: 100 })
  const task = old.runs.find(run => run.scene_id === '2')
  for (let i = 0; i < 100; i++) {
    const late = await request(api + '/api/v1/film/tasks/' + task.task_id + '/status')
    const current = await request(race + query)
    if (late.status === 'succeeded' && current.runs.filter(run => run.review_status === 'passed').length === 2) break
    await delay(100)
  }
  assert.equal((await request(api + '/api/v1/film/tasks/' + task.task_id + '/status')).status, 'succeeded')
  const latest = await request(race + query)
  assert.deepEqual(latest.runs.map(run => run.scene_id), ['1', '4'])
  assert.deepEqual(latest.waiting_scene_ids, [])
  assert.equal(latest.runs.filter(run => run.review_status === 'passed').length, 2)
  if (context) {
    const text = '阿青进门。'
    await request(chapters, 'POST', { id: 'notes', project_id: 'canvas-project', title: '补充', index: 2, raw_text: text })
    const draft = crypto.randomUUID()
    const notes = chapters + '/notes/storyboard-drafts/' + draft
    const readNotes = () => request(notes + query)
    const initial = await request(notes + query, 'PUT', { revision: 0, stage: 'configure',
      scenes: [{ id: 'door', title: '开场', span: { start: 0, end: text.length } }],
      source_version: Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex') })
    await request(notes + '/context' + query, 'PUT', { revision: initial.revision, scene_id: 'door',
      shooting_notes: [{ id: 'lighting', text: '自然光', choice: 'adopt' }], model_id: 'story-video-model' })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=notes&draft=' + draft)
    await button('批量提取对象').click()
    await button('提取所选（1 场）').click()
    const candidate = page.getByRole('article', { name: '阿青 · 待采用' })
    await candidate.waitFor()
    const pendingNotes = await readNotes()
    await page.setViewportSize({ width: 390, height: 844 })
    await editNote.click()
    await note.fill('停在门前')
    await page.context().setOffline(true)
    await saveNote.click()
    await page.getByRole('alert').filter({ hasText: /网络|失败|fetch/i }).first().waitFor()
    assert.equal(await note.inputValue(), '停在门前')
    await page.screenshot({ path: join(output, 'scene-note-retry.png') })
    await page.context().setOffline(false)
    await saveNote.click()
    await page.getByText('停在门前', { exact: true }).waitFor()
    await page.reload()
    await candidate.waitFor()
    const savedNotes = await readNotes()
    assert.deepEqual(savedNotes.contexts.door, { ...pendingNotes.contexts.door, note: '停在门前' })
    assert.deepEqual(savedNotes.shooting_notes, pendingNotes.shooting_notes)
    assert.deepEqual(savedNotes.object_task_ids, pendingNotes.object_task_ids)
    await page.setViewportSize({ width: 1366, height: 768 })
    const options = await request(notes + '/objects' + query + '&scene_id=door')
    const objectId = options.candidates[0].id
    const adopted = await request(notes + '/context' + query, 'PUT', {
      revision: savedNotes.revision, scene_id: 'door', note: '停在门前', model_id: 'story-video-model',
      object_action: 'adopt', object_task: options.task_id, choices: { [objectId]: 'object-browser-character' },
      expected_images: { [objectId]: 'object-browser-image' },
    })
    const images = api + '/api/v1/studio/entities/character/object-browser-character/images'
    const image = images + '/' + (await request(images)).items[0].id
    await request(image, 'PATCH', { file_id: 'costume-image' })
    await page.reload()
    const expired = page.getByText('项目参考已失效，请更新对象参考', { exact: true }).first()
    await expired.waitFor()
    await editNote.click()
    await note.fill('推门特写')
    await saveNote.click()
    await page.getByText('推门特写', { exact: true }).waitFor()
    await page.reload()
    await expired.waitFor()
    const updated = await readNotes()
    assert.deepEqual(updated.contexts.door, { ...adopted.contexts.door, note: '推门特写' })
    assert.deepEqual(updated.expired_reference_ids, ['door'])
    await request(image, 'PATCH', { file_id: 'object-browser-image' })
  }
  const soloId = crypto.randomUUID()
  const solo = chapters + '/queue/storyboard-drafts/' + soloId
  await request(solo + query, 'PUT', { revision: 0, stage: 'configure', scenes: [scenes[1]], source_version })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + soloId)
  await button('生成分镜（1 场）').click()
  await button('创建画布').waitFor()
  const original = await request(solo + query)
  const reviewed = async () => (await (await fetch(controls)).json()).storyboard_review_calls
  const redo = async () => {
    await button('重做本场').click()
    await button('确认重做本场').click()
    await page.getByText('保留原候选', { exact: true }).waitFor()
  }
  await request(controls, 'POST', { storyboard_review_fail_on: await reviewed() + 1 })
  await redo()
  await button('沿用原候选').waitFor()
  const failure = (await request(solo + query)).runs[0]
  const project = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(project)
  await button('查看分镜异常').click()
  await page.waitForURL(url => url.searchParams.get('task') === failure.task_id)
  await button('沿用原候选').waitFor()
  await page.reload()
  await button('沿用原候选').click()
  await button('创建画布').waitFor()
  assert.equal((await request(solo + query)).runs[0].task_id, original.runs[0].task_id)
  await request(controls, 'POST', { storyboard_review_release: 0 })
  await redo()
  await button('取消任务').click()
  await request(controls, 'POST', { storyboard_review_release: 100 })
  await button('沿用原候选').click()
  await button('创建画布').waitFor()
  assert.equal((await request(solo + query)).runs[0].task_id, original.runs[0].task_id)
  await request(controls, 'POST', { storyboard_review_conflict_on: await reviewed() + 1 })
  await redo()
  await button('拒绝建议').waitFor()
  const waiting = (await request(solo + query)).runs[0]
  const pending = await request(api + '/api/v1/film/tasks?project_id=canvas-project')
  const item = pending.items.find(item => item.task_id === waiting.task_id)
  assert.equal(item.source.question_id, waiting.question.id)
  assert.equal(item.source.scene_id, '2')
  await page.goto(project)
  await button('查看分镜问题').click()
  await button('拒绝建议').waitFor()
  const target = new URL(page.url())
  assert.equal(target.searchParams.get('question'), waiting.question.id)
  assert.equal(target.searchParams.get('scene'), '2')
  await page.goto(project)
  await button('任务中心').click()
  const row = page.locator('.app-task-card').filter({ hasText: '生成分镜 · 第二场' }).first()
  await row.getByRole('button', { name: /查.*看/ }).click()
  await page.waitForURL(url => url.searchParams.get('task') === waiting.task_id)
  await button('拒绝建议').waitFor()
  const stale = new URL(target)
  stale.searchParams.set('scene', 'unexpected')
  await page.goto(stale.href)
  await button('返回章节列表').waitFor()
  assert.equal(await button('拒绝建议').count(), 0)
  assert.equal((await fetch(solo + '?project_id=other')).status, 404)
  await page.goto(target.href)
  await button('拒绝建议').click()
  await button('确认本场警告').waitFor()
  assert.equal(await button('创建画布').count(), 0)
  assert.deepEqual((await request(solo + query)).runs[0].previous_shots, ['起身。'])
  await button('确认本场警告').click()
  await page.getByText('本场警告已确认').waitFor()
  const approved = (await request(solo + query)).runs[0]
  assert.notEqual(approved.task_id, original.runs[0].task_id)
  assert.deepEqual(approved.previous_shots, [])
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + original.canvas_id)
  const formal = await request(api + '/api/v1/studio/generation-canvases/' + original.canvas_id + query)
  assert.equal(formal.document.storyboard.scenes[0].task_id, approved.task_id)
  await page.goto(target.href)
  await page.waitForURL('**/canvases/' + original.canvas_id)
  await page.goto(stale.href)
  await button('返回章节列表').click()
  await page.waitForURL(url => url.searchParams.get('tab') === 'chapters' && !url.searchParams.has('draft'))
  assert.deepEqual(errors, [])
  console.log('Storyboard impact passed')
} catch (error) {
  console.log(await page?.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
