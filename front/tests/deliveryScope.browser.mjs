import { openCardList, closeCanvasDetails, moveCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const retry = process.argv.includes('--retry')
const rollback = process.argv.includes('--rollback')
const permissions = process.argv.includes('--permissions')
const checkState = rollback || permissions
const lost = checkState || process.argv.includes('--lost-receipt')
const recover = lost || process.argv.includes('--recover')
const settled = process.argv.includes('--settled')
const inflight = settled || process.argv.includes('--inflight')
const withdraw = inflight || process.argv.includes('--withdraw')
const shrink = withdraw || process.argv.includes('--shrink')
const restore = shrink || recover || retry || process.argv.includes('--restore')
const limited = process.argv.includes('--assistant-limited')
const resumeProduction = limited || process.argv.includes('--resume-production')
const scriptCopy = resumeProduction || process.argv.includes('--script-copy')
const latePrompt = process.argv.includes('--late-prompt')
const originalSheet = process.argv.includes('--original-sheet')
const originalClaim = process.argv.includes('--original-claim')
const originalScope = originalClaim || originalSheet || process.argv.includes('--original-scope')
const shootMixed = originalScope || latePrompt || scriptCopy || process.argv.includes('--shoot-mixed')
const fixture = shootMixed && await (await import('./shootMixed.mjs')).prepareVideo(scriptCopy, latePrompt, resumeProduction)
const promptChoice = process.argv.includes('--prompt-choice')
const reply = '请在交付区核对当前可交范围。'
const assistant = limited ? await (await import('./optimizeCheck.mjs')).fixture(27314, reply)
  : latePrompt ? await (await import('./latePrompt.mjs')).provider() : promptChoice && await (await import('./promptChoice.mjs')).provider()
const prepareMixed = promptChoice || shootMixed || process.argv.includes('--prepare-mixed')
const crossFiles = process.argv.includes('--cross-files')
if (crossFiles) {
  assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:39364')
  assert.match(process.env.S3_BUCKET_NAME ?? '', /^jf64-[0-9]+$/)
  assert.equal(process.env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:33264\/jellyfish_check_s12b64_\d+$/)
}
const mixedFirst = crossFiles || prepareMixed || process.argv.includes('--mixed-first')
const taskFocus = process.argv.includes('--task-focus')
const pendingWork = taskFocus || mixedFirst || process.argv.includes('--pending-work')
const dynamic = process.argv.includes('--dynamic')
const shared = dynamic || process.argv.includes('--shared')
const updateDesign = process.argv.includes('--update-design')
const keepCamera = process.argv.includes('--keep-camera')
const resolveDesign = keepCamera || process.argv.includes('--resolve-design')
const compare = resolveDesign || updateDesign || process.argv.includes('--compare')
const separate = process.argv.includes('--separate')
const placement = process.argv.includes('--placement')
const progress = process.argv.includes('--progress')
const firstRace = process.argv.includes('--first-race')
const oldScript = firstRace || process.argv.includes('--old-script')
const dual = process.argv.includes('--dual')
const increment = dual || oldScript || progress || placement || compare || separate || process.argv.includes('--increment')
const pairDelete = process.argv.includes('--pair-delete')
const naming = pairDelete || process.argv.includes('--naming')
const raceFile = process.argv.includes('--race-file')
const fileExit = process.argv.includes('--file-exit')
if (fileExit) {
  assert.equal(process.env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:33219\/jellyfish_check_s12b19_\d+$/)
}
const protectCopy = fileExit || raceFile || process.argv.includes('--protect-copy')
const deleteChapter = process.argv.includes('--delete-chapter')
const copyPlan = deleteChapter || protectCopy || process.argv.includes('--copy-delivered')
const partial = copyPlan || naming || increment || process.argv.includes('--partial')
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: increment ? 's09b08-' : partial ? 's09b06-' : 's09b03-', port: increment ? 39708 : partial ? 39706 : 39703, apiPort: increment ? 39808 : partial ? 39806 : 39803,
  ...(dual ? { prefix: 's09b55-', port: 39755, apiPort: 39855 } : {}),
  ...(copyPlan ? { prefix: 's09b51-', port: 39751, apiPort: 39851 } : {}),
  ...(deleteChapter ? { prefix: 's09b54-', port: 39754, apiPort: 39854 } : {}),
  ...(raceFile ? { prefix: 's09b63-', port: 39763, apiPort: 39863 } : {}),
  ...(protectCopy && !raceFile ? { prefix: 's09b53-', port: 39753, apiPort: 39853 } : {}),
  ...(oldScript ? { prefix: 's09b10-', port: 39710, apiPort: 39810 } : {}),
  ...(firstRace ? { prefix: 's09b58-', port: 39758, apiPort: 39858 } : {}),
  ...(naming ? { prefix: 's09b17-', port: 39717, apiPort: 39817 } : {}),
  ...(pairDelete ? { prefix: 's09b52-', port: 39752, apiPort: 39852 } : {}),
  ...(pendingWork ? { prefix: 's09b07-', port: 39707, apiPort: 39807 } : {}),
  ...(taskFocus ? { prefix: 's09b66-', port: 39766, apiPort: 39866 } : {}),
  ...(mixedFirst ? { prefix: 's09b28-', port: prepareMixed ? 20301 : 39728, apiPort: prepareMixed ? 20302 : 39828 } : {}),
  ...(promptChoice ? { prefix: 's10b15-', port: 21502, apiPort: 21503 } : {}),
  ...(shootMixed ? { prefix: 's10b05-', port: 20502, apiPort: 20503 } : {}),
  ...(originalScope && { prefix: 's10b50-', port: 25002, apiPort: 25003 }),
  ...(originalClaim && { prefix: 's10b53-', port: 25302, apiPort: 25303 }),
  ...(originalSheet && { prefix: 's10b52-', port: 25202, apiPort: 25203 }),
  ...(latePrompt && { prefix: 's10b16-', port: 21602, apiPort: 21603 }),
  ...(progress ? { prefix: 's09b09-', port: 39709, apiPort: 39809 } : {}),
  ...(dynamic ? { prefix: 's09b41-', port: 39741, apiPort: 39841 } : shared ? { prefix: 's09b15-', port: 39715, apiPort: 39815 } : {}),
  ...(restore ? { prefix: 's09b47-', port: 39747, apiPort: 39847 } : {}),
  ...(shrink ? { prefix: 's09b48-', port: 39748, apiPort: 39848 } : {}),
  ...(withdraw ? { prefix: 's09b49-', port: 39749, apiPort: 39849 } : {}),
  ...(recover ? { prefix: 's09b60-', port: 39760, apiPort: 39860 } : {}),
  ...(rollback ? { prefix: 's09b61-', port: 39761, apiPort: 39861 } : {}),
  ...(permissions ? { prefix: 's09b62-', port: 39762, apiPort: 39862 } : {}),
  ...(retry ? { prefix: 's09b59-', port: 39759, apiPort: 39859 } : {}),
  ...(placement ? { prefix: 's09b31-', port: 39731, apiPort: 39831 } : {}),
  ...(separate ? { prefix: 's09b12-', port: 39712, apiPort: 39812 } : {}),
  ...(resolveDesign ? { prefix: 's09b34-', port: 39734, apiPort: 39834 } : updateDesign ? { prefix: 's09b33-', port: 39733, apiPort: 39833 } : compare ? { prefix: 's09b32-', port: 39732, apiPort: 39832 } : {}),
  ...(keepCamera && { prefix: 's10b41-', port: 24102, apiPort: 24103 }),
  ...(inflight ? { prefix: 's09b64-', port: 39764, apiPort: 39864 } : {}),
  ...(scriptCopy && { prefix: 's10b07-', port: 20702, apiPort: 20703 }),
  ...(resumeProduction && { prefix: 's10b73-', port: 27302, apiPort: 27303 }),
  ...(limited && { prefix: 's11i81-', port: 27312, apiPort: 27313 }),
  ...(crossFiles && { prefix: 's12b64-', port: 37464, apiPort: 37564 }),
  ...(fileExit && { prefix: 's12b19-', port: 37419, apiPort: 37519 }),
  env: { ...(shootMixed && { CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture.path }), ...(rollback ? { CANVAS_BROWSER_DELIVERY_FAILURE: '1' } : {}), ...(inflight ? { CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' } : {}), ...(mixedFirst || keepCamera ? { CANVAS_TEST_CONTEXT: '0' } : {}), ...(pairDelete || protectCopy ? { CANVAS_BROWSER_ROLLBACK_PLAN: '1' } : {}), ...(separate || shrink ? { CANVAS_BROWSER_TRIAL_TEXT: '1' } : {}), PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    ...(assistant && { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url }),
    ...(scriptCopy && { CANVAS_BROWSER_EXPECT_SOURCE: '黑场。', CANVAS_BROWSER_REVISION: JSON.stringify({
      text: '夜幕降临。终场。', edited: { ANALYSIS: { identities: [], empty: [{ unit: 1, excerpt: '夜幕降临。终场。', reason: '没有具体人物' }] } },
    }) }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
}).catch(error => { if (assistant) assistant.close(); throw error })
journey: try {
  if (copyPlan || increment || naming || pendingWork || restore || shared) console.log(output)
  const page = await device()
  page.setDefaultNavigationTimeout(90000)
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [
    { id: 'yard', location: '空院', items: [{ id: pendingWork ? 'dawn' : 'mist', kind: 'action', text: '清晨，薄雾漫过空院。' }] },
    { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] },
    ...Array.from({ length: 18 }, (_, i) => ({
      id: 's' + (i + 3), location: '仓库' + (i + 3),
      items: [{ id: 'a' + (i + 3), kind: 'action', text: '敲门 ' + (i + 3) }],
    })),
  ]
  if (progress) scenes[4].items.push({ id: 'exit', kind: 'action', text: '门关上。' })
  scenes[2].participants = [{ id: 'guest', name: '来客', object_id: 'person', position: '门外' }]
  scenes[2].items[0].participant_ids = ['guest']
  const objects = [{ id: 'person', name: naming ? '林渡' : '阿青', origin: 'manual' }]
  if (partial) {
    objects.push({ id: 'other', name: naming ? '林渡' : '阿青', origin: 'manual' }, { id: 'absent', name: '只提及', origin: 'manual' })
    scenes[0].participants = ['person', 'person', 'person', 'other', 'absent'].map((object_id, i) => ({
      id: 'p' + i, name: ['店主', '少年', '梦中人', '同名来客', '只提及'][i], object_id,
    }))
    Object.assign(scenes[0].items[0], {
      participant_ids: scenes[0].participants.map(p => p.id), participation: { p4: { modes: ['mentioned'] } },
      attributes: { objects: '怀表' },
    })
  }
  if (oldScript) scenes[0].items.push({ id: 'line', kind: 'dialogue', text: '快进来。', participant_ids: ['p0'],
    participation: { p0: { roles: ['speaker'] } } })
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  const query = '?project_id=canvas-project'
  const trial = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const trialUrl = studio + '/generation-canvases/' + trial.id + query
  const initial = await send(trialUrl)
  const shot = { id: 'door', name: '试拍', type: 'direction.shot', visible_result: { text: '画布手改' } }
  await send(trialUrl, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, ...initial.document.cards] } }, 'PUT')
  const { send: read } = storyboardRequests(await device(), controls)
  const original = await read(trialUrl)
  assert.ok(original.document.cards.some(card => card.id === 'door'))
  const canvases = await read(studio + '/generation-canvases')
  console.log('独立试拍', trial.id, original.revision)
  const image = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: 'canvas-project', file: { name: 'study.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const file = studio + '/files/' + file_id
  let extraImage, extraId
  if (checkState) {
    extraImage = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 128
      return canvas.toDataURL().split(',')[1]
    })
    const extra = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', file: { name: 'yard.png', mimeType: 'image/png', buffer: Buffer.from(extraImage, 'base64') },
    } })
    assert.ok(extra.ok(), await extra.text())
    extraId = (await extra.json()).data.id
    assert.notEqual(extraId, file_id)
    console.log('补交原图', extraId)
  }
  const library = crypto.randomUUID()
  if (protectCopy) {
    await send(studio + '/projects', { id: library, name: '共享图库', style: '真人都市' })
    const joined = await page.request.put(file + '/projects/' + library + '?request_id=' + crypto.randomUUID())
    assert.ok(joined.ok(), await joined.text())
  }
  const target = path + '/shooting-plans/' + crypto.randomUUID()
  const base = { edit_token: crypto.randomUUID(), name: '分批准备', basis_version: chapter.basis_version }
  let batch = await send(target, { ...base, revision: 0, direction: { carry: partial ? [] : [
    { source: 'end', target: 'a3', participant: 'guest', subject: '下车姿态', need: 'board', explanation: '' },
  ] } }, 'PUT')
  if (partial) {
    const update = async body => { batch = await send(target, { ...base, revision: batch.revision, ...body }, 'PUT') }
    const original = crypto.randomUUID()
    await update({ add_object: { id: original, name: '守门人', scene_id: 'yard', mode: 'present' } })
    await update({ object_decision: { scene_id: 'yard', object_ids: ['manual:' + original], choice: { method: 'independent' } } })
    const object_id = 'script:person'
    const looks = [crypto.randomUUID(), crypto.randomUUID()]
    for (const [i, name] of ['成年', '少年'].entries()) {
      await update({ shared_look: { id: looks[i], name, object_id, description: name + '，头戴礼帽' } })
      await update({ arrangement: { scene_id: 'yard', item_id: 'mist', participant_id: 'p' + i, separate: false,
        state: '湿衣', position: '院内', look_id: looks[i] } })
    }
    for (const scene_id of ['yard', 's3']) await update({ object_design: {
      scene_id, object_id, purposes: ['subject'], members: [], relations: [],
      ...(scene_id === 's3' ? { look_id: looks[0], variation: '衣服已干', reference_note: '仓库用图', reference_file_id: file_id }
        : { variation: '衣摆与雨幕混在一起' }),
    } })
    if (copyPlan) await update({ direction: { art: { s3: { text: '仓库暖黄光' } } } })
  }
  const prepareLimited = async first => {
    const scene = first ? 's10' : 'yard'
    const originalPlan = await read(target)
    await click('编辑摄影方向')
    await page.getByLabel('摄影场次').selectOption(scene, { timeout: 5000 })
    await click('打开方案助手')
    if (!first) {
      await page.getByLabel('给方案助手发消息').fill('请核对本场可交范围，保留受限项，不要生成。')
      const post = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
      await click('发送消息')
      const response = await post
      assert.ok(response.ok(), await response.text())
    }
    await page.getByText(reply, { exact: true }).first().waitFor({ timeout: 15000 })
    const turns = await read(target + '/assistant')
    assert.equal(turns.length, 1)
    assert.ok(turns[0].skills.some(s => s.id === 'shot-staging'))
    assert.equal(assistant.discussionCalls.length, 2)
    assert.equal(assistant.discussionCalls[1].at(-1).tool_call_id, 'skill')
    await click('预览交付影响')
    const impact = page.getByRole('region', { name: '交付影响' })
    const scope = impact.getByLabel('预览范围')
    await scope.selectOption('all', { timeout: 5000 })
    const preview = await impact.innerText()
    assert.match(preview, /受限，请先完成前场分镜/)
    assert.match(preview, /镜头存在冲突/)
    if (first) {
      assert.ok(preview.includes(first.id))
      assert.match(preview, /保留现有位置及选片/)
      assert.match(preview, /可补交新镜卡/)
      assert.deepEqual(await read(studio + '/generation-canvases/' + first.id + query), first)
    } else assert.match(preview, /首次交付将新建配对画布/)
    await scope.selectOption('scene')
    await click(first ? '在交付区核对本场补交' : '在交付区核对本场首交')
    assert.ok(await page.getByLabel(first ? '拟交付第 10 场' : '拟交付第 1 场', { exact: true }).isChecked())
    assert.deepEqual(await read(target), originalPlan)
    console.log('助手预选', scene, turns[0].command.request_id)
  }
  for (const n of [1, 3, 5, 8]) {
    const shot_id = crypto.randomUUID()
    batch = await send(target, { ...base, revision: batch.revision, add_shot: {
      id: shot_id, item_ids: [scenes[n - 1].items[0].id], intent: '留存' + n, technique: '平视',
      picture: '场景' + n, duration: 4, ...(!partial && !restore && n === 5 ? { limit_seconds: 2 } : {}),
    } }, 'PUT')
    if (n === 8 || (checkState && n === 1)) for (const intent of ['远景', '近景']) batch = await send(target, { ...base, revision: batch.revision, plan_still: {
      shot_id, approach_id: shot_id, position: { position_id: crypto.randomUUID(), purpose: 'image', intent },
      ...(intent === '近景' ? { file_id: n === 1 ? extraId : file_id } : {}),
    } }, 'PUT')
  }
  if (mixedFirst) {
    const save = async patch => { batch = await send(target, { ...base, revision: batch.revision, ...patch }, 'PUT') }
    if (prepareMixed) {
      const settings = api + '/api/v1/llm/model-settings'
      await send(settings, { default_text_model_id: (await send(settings)).default_text_model_id,
        default_video_model_id: 'story-video-model' }, 'PUT')
    }
    const complete = crypto.randomUUID()
    await save({ add_shot: { id: complete, item_ids: ['a9'], intent: '全景', technique: '平视', picture: '场景9', duration: 4 } })
    if (prepareMixed) await save({ add_shot: { id: crypto.randomUUID(), item_ids: ['a10'], intent: '未选', technique: '平视', picture: '未选仓库', duration: 4 } })
    const still = { shot_id: complete, approach_id: complete, purpose: 'start_frame', position_id: 'opening' }
    await save({ plan_still: { shot_id: complete, approach_id: complete,
      position: { purpose: still.purpose, position_id: still.position_id, intent: '雨中' } } })
    await save({ write_prompt: { ...still, text: '雨中仓库' } })
    const shot_id = batch.shots[3].id
    const owner = { shot_id, approach_id: shot_id }
    const model_id = 'story-video-model'
    await send(api + '/api/v1/llm/models/' + model_id, { capability_profile: { video_modes: {
      text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [5] } },
    } } }, 'PATCH')
    await save({ video_selection: { scene_id: 's8', model_id } })
    await save({ plan_still: { ...owner, position: { position_id: 'sound', purpose: 'audio', intent: '门外雨声' } } })
    const plan_video = ['front', 'back'].map((position_id, i) => ({
      ...owner, position: { position_id, purpose: 'segment', start: i ? '抬手' : '进门', end: i ? '挥手' : '抬手',
        handoff: i ? '' : '保持姿势', intent: '进门挥手' },
      segment: i ? {} : { bridge: { kind: 'manual' } }, start_seconds: i * 2, end_seconds: i * 2 + 2,
      model_id, mode: 'text_to_video', resolution: '720p', ratio: '16:9', seconds: 5,
    }))
    await save({ plan_video })
    for (const [row, text] of [[batch.still_positions[0], '院门远景'], [plan_video[0], '进门抬手']]) {
      const { position_id, purpose } = row.position
      await save({ write_prompt: { ...owner, position_id, purpose, text } })
    }
  }
  let candidate, correction, waiting, running, following
  const result = task => read(api + '/api/v1/film/tasks/' + task + '/result')
  const until = async (task, status) => {
    for (let i = 0; i < 100; i++) {
      const row = await result(task)
      if (row.status === status) return row
      assert.notEqual(row.status, 'failed', row.error)
      await page.waitForTimeout(150)
    }
    assert.fail(task + ' ' + status)
  }
  if (copyPlan) {
    const { shot_id, approach_id, position } = batch.still_positions[0]
    batch = await send(target, { ...base, revision: batch.revision, write_prompt: {
      shot_id, approach_id, position_id: position.position_id, purpose: 'image', text: '原方案专用远景',
    } }, 'PUT')
    assert.equal(batch.position_prompts[0].text, '原方案专用远景')
    candidate = (await send(target + '/direction-tasks', {
      edit_token: base.edit_token, revision: batch.revision, target: 's3', request_id: crypto.randomUUID(),
    })).task_id
    await until(candidate, 'succeeded')
    assert.ok((await read(target + '/discard-preview')).plan.tasks.some(t => t.id === candidate))
  }
  if (pendingWork) {
    const start = async (scene, options) => (await send(target + '/direction-tasks', {
      edit_token: base.edit_token, revision: batch.revision, storyboard: true, target: scene,
      request_id: crypto.randomUUID(), ...options,
    })).task_id
    candidate = await start('yard')
    await until(candidate, 'succeeded')
    correction = await start('yard', { shot_review: {
      focus: 'sound', shot_id: batch.shots[0].id, correction: '漏掉汽笛尾声',
    } })
    await until(correction, 'succeeded')
    waiting = await start('s6', { wait_for_scene: 'later' })
    if (!shootMixed) await send(controls, { report_mode: 'hold-scope' })
    running = await start('s7')
    await until(running, shootMixed ? 'succeeded' : 'running')
    if (taskFocus) following = await start('s10')
  }
  await send(target + '/editor', { edit_token: base.edit_token, action: 'release' })
  const emptyPath = path + '/shooting-plans/' + crypto.randomUUID()
  const empty = await send(emptyPath, { ...base, name: '尚未分镜', revision: 0 }, 'PUT')
  await send(emptyPath + '/editor', { edit_token: base.edit_token, action: 'release' })
  const singlePath = path + '/shooting-plans/' + crypto.randomUUID()
  let single
  const makeSingle = async (singlePath, name) => {
    let single = await send(singlePath, { ...base, name, revision: 0 }, 'PUT')
    for (const item of progress ? ['mist', 'a5', 'exit'] : ['mist', 'a5']) {
      single = await send(singlePath, { ...base, revision: single.revision, name, add_shot: {
        id: crypto.randomUUID(), ...(oldScript && item === 'mist' ? {
          item_ids: ['mist', 'line'], source_ranges: { mist: { scope: '薄雾' }, line: { scope: '整句' } },
          beats: [{ kind: 'dialogue', item_id: 'line', first: 1, last: 4, start: 0, seconds: 2 }],
        } : { item_ids: [item] }), intent: '单镜' + item, technique: '平视', picture: '场景', duration: 4,
      } }, 'PUT')
    }
    if (keepCamera) {
      const settings = api + '/api/v1/llm/model-settings'
      const model = 'story-video-model'
      await send(settings, { default_text_model_id: (await send(settings)).default_text_model_id, default_video_model_id: model }, 'PUT')
      await send(api + '/api/v1/llm/models/' + model, { capability_profile: { video_modes: {
        text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [5] } },
      } } }, 'PATCH')
      const shot_id = single.shots[1].id
      const owner = { shot_id, approach_id: shot_id }
      const position = { purpose: 'start_frame', position_id: 'opening' }
      single = await send(singlePath, { ...base, name, revision: single.revision,
        plan_still: { ...owner, position: { ...position, intent: '院门' } } }, 'PUT')
      single = await send(singlePath, { ...base, name, revision: single.revision,
        write_prompt: { ...owner, ...position, text: '原定院门' } }, 'PUT')
    }
    await send(singlePath + '/editor', { edit_token: base.edit_token, action: 'release' })
    return single
  }
  if (partial) single = await makeSingle(singlePath, '单镜首交')
  let before = await read(controls)
  assert.ok(before.analysis_calls.length > 0)
  let usages = await read(file)
  assert.equal(usages.plan_locations.length, partial ? 2 : 1)
  let tasks = await read(api + '/api/v1/film/tasks')
  // 在途任务会推进状态，核对任务身份及受控端原始记录，单独放行明确的准备请求。
  const taskIds = rows => rows.items.map(row => row.task_id).sort()
  const verifyTraffic = (after, allowed = []) => {
    for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads']) {
      if (!allowed.includes(key)) assert.deepEqual(after[key], before[key], key)
    }
  }
  const verifyIdle = async (request = read) => {
    assert.deepEqual(await request(api + '/api/v1/film/tasks'), tasks)
    verifyTraffic(await request(controls))
  }
  await page.goto(url + '&canvases=' + id)
  if (firstRace) {
    const { checkFirstRace } = await import('./firstDeliveryRace.mjs')
    await checkFirstRace({ device, studio, url: url + '&canvases=' + id, path, query, send, read, makeSingle, scenes, objects, file })
    await verifyIdle()
    console.log(id, file_id, tasks.items.length, before.analysis_calls.length, before.media_calls.length)
    break journey
  }
  if (shared) {
    const { openCanvasCard } = await import('./generationCanvasWorkbench.browser-helpers.mjs')
    const targets = dynamic ? ['yard', 'later', 's7', 's8', 's9'] : ['s5', 's6', 's7']
    const endpoint = path + '/shooting-plans/' + crypto.randomUUID()
    let plan
    const save = async body => {
      plan = await send(endpoint, { ...base, name: '走廊', revision: plan?.revision ?? 0, ...body }, 'PUT')
    }
    await save({ direction: { art: Object.fromEntries(targets.map(id => [id, { text: '走廊' + id }])),
      shared: [{ targets, text: dynamic ? '走廊冷白光' : '摄影沿墙跟拍' }] } })
    await save({ direction: { ...plan.direction, spaces: [{ targets, layout: '走廊两侧', passage: '向东通行' }] } })
    for (const n of dynamic ? [1, 2, 7, 9] : [5, 6, 7, 8]) await save({ add_shot: { id: crypto.randomUUID(), item_ids: [n === 1 ? 'mist' : n === 2 ? 'end' : 'a' + n],
      ...(dynamic && n === 7 ? { item_ids: ['a7', 'a8'], source_ranges: {
        a7: { scope: '敲门', handoff: '穿过走廊' }, a8: { scope: '进屋' },
      } } : {}),
      intent: '敲门' + n, technique: '平视', picture: '敲门 ' + n, duration: 4 } })
    for (const [shot_id, rows] of Object.entries(plan.shot_designs)) {
      for (const row of rows) await save({ apply_design: { shot_id, source: row.source, status: 'here', note: '在门前停下' } })
    }
    await send(endpoint + '/editor', { edit_token: base.edit_token, action: 'release' })
    await page.reload()
    await click('走廊')
    const select = n => page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
    const preview = page.getByRole('region', { name: '交付准备预览' })
    const submit = async (name, action) => {
      const pending = page.waitForResponse(r => r.url().includes('/' + action + '?'))
      await preview.getByRole('button', { name }).click({ timeout: 5000 })
      const response = await pending
      assert.ok(response.ok(), await response.text())
      return (await response.json()).data
    }
    await select(dynamic ? 1 : 5)
    await select(dynamic ? 2 : 6)
    assert.match(await preview.innerText(), /本批未纳入.*第 7 场/)
    const first = await submit('交付并打开新画布', 'first-delivery')
    const canvas = studio + '/generation-canvases/' + first.canvas_id + query
    await page.waitForURL('**/canvases/' + first.canvas_id)
    const initial = await read(canvas)
    assert.equal(initial.document.fixed_source.shared_designs.length, 2)
    const history = studio + '/generation-canvases/' + first.canvas_id + '/runtime' + query
    const runs = (await read(history)).runs
    if (dynamic) {
      const document = structuredClone(initial.document)
      document.design_requirements = { direction: '走廊冷白光' }
      const modelIds = first.added.map(({ card_id }, i) => {
        const model_card_id = 'light' + i
        document.cards.find(c => c.id === card_id).productions = [{ model_card_id, role: 'text' }]
        document.cards.push({ id: model_card_id, type: 'model.text', model_id: 'canvas-project-text',
          prompt: { segments: [{ kind: 'text', text: '原文。', id: 'original' }, { kind: 'instruction', id: 'light',
            command: '画布共同要求', parameters: { role: 'direction', canvas_id: document.id }, references: [] }] } })
        return model_card_id
      })
      await send(canvas, { request_id: crypto.randomUUID(), expected_revision: initial.revision, document }, 'PUT')
      const sample = await read(canvas)
      const inputs = async () => Promise.all(modelIds.map(async key =>
        (await read(studio + '/generation-canvases/' + first.canvas_id + '/cards/' + key + '/compile' + query)).text))
      const cold = await inputs()
      assert.deepEqual(cold, ['原文。走廊冷白光', '原文。走廊冷白光'])
      assert.ok((await send(endpoint + '/editor', { edit_token: base.edit_token, action: 'open' })).writable)
      await save({ direction: { ...plan.direction, shared: [{ targets, text: '走廊暖黄光' }] } })
      await send(endpoint + '/editor', { edit_token: base.edit_token, action: 'release' })
      await page.goto(url + '&canvases=' + id)
      await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: plan.name, exact: true }) })
        .getByRole('button', { name: '拍摄设计' }).click()
      await click('查看设计差异')
      const area = page.getByRole('region', { name: '动态文字范围' })
      await area.getByLabel('应用范围').selectOption('scene:later', { timeout: 5000 })
      assert.match(await area.innerText(), /第 1 场.*原文。走廊冷白光 → 原文。走廊冷白光.*第 2 场.*原文。走廊冷白光 → 原文。走廊暖黄光/s)
      assert.deepEqual(await inputs(), cold)
      let request
      const apply = async () => {
        const waiting = page.waitForResponse(r => r.url().includes('/apply-dynamic') && r.request().method() === 'POST')
        await click('确认动态文字')
        const response = await waiting
        assert.ok(response.ok(), await response.text())
        const receipt = (await response.json()).data
        request = response.request().postDataJSON()
        assert.ok(request.request_id)
        assert.deepEqual(await send(response.url(), request), receipt)
        console.log(id, plan.id, first, receipt, file_id, before.analysis_calls.length, before.media_calls.length)
        const latest = await read(canvas)
        assert.equal(latest.revision, receipt.canvas_revision)
        assert.deepEqual(latest.document.cards, sample.document.cards)
        assert.deepEqual(latest.document.fixed_source, sample.document.fixed_source)
        assert.deepEqual(latest.document.design_requirements, sample.document.design_requirements)
        await area.waitFor()
        return latest.document
      }
      // 预览后模型限制收紧，复核实际展开全文，不能只计算手写的「原文。」。
      const modelUrl = api + '/api/v1/llm/models/canvas-project-text'
      const profile = (await read(modelUrl)).capability_profile
      const limit = max_prompt_chars => send(modelUrl, { capability_profile: { ...profile, max_prompt_chars } }, 'PATCH')
      await limit(7)
      const conflict = page.waitForResponse(r => r.url().includes('/apply-dynamic') && r.request().method() === 'POST')
      await click('确认动态文字')
      assert.equal((await conflict).status(), 409)
      await page.getByText(/light1.*正文展开后 8 字，超过模型上限 7 字/).waitFor({ timeout: 5000 })
      assert.deepEqual(await read(canvas), sample)
      assert.deepEqual(await inputs(), cold)
      await limit(8)
      const undo = async (batch, current = batch) => {
        assert.equal(batch.delivery_undo_revision, batch.revision)
        const receipt = await send(endpoint + '/undo-delivery' + query + '&canvas_id=' + first.canvas_id +
          '&canvas_revision=' + current.revision + '&delivery_revision=' + batch.revision, {})
        const after = await read(canvas)
        assert.equal(after.revision, receipt.canvas_revision)
        assert.equal(after.delivery_undo_revision, undefined)
        console.log('动态撤销', receipt)
        return { receipt, after }
      }
      await apply()
      const single = await undo(await read(canvas))
      assert.deepEqual(single.after.document, sample.document)
      assert.deepEqual(await inputs(), cold)
      await click('收起设计差异')
      await click('查看设计差异')
      await area.getByLabel('应用范围').selectOption('scene:later')
      await apply()
      assert.deepEqual(await inputs(), [cold[0], '原文。走廊暖黄光'])
      await area.getByLabel('应用范围').selectOption('scene:s7')
      const expand = area.getByRole('checkbox', { name: /同意扩大到.*第 8 场/ })
      await expand.waitFor({ timeout: 5000 })
      assert.ok(await area.getByRole('button', { name: '确认动态文字' }).isDisabled())
      const prior = await read(canvas)
      for (const [patch, status] of [
        [{}, 409], [{ canvas_revision: prior.revision, shot_ids: [plan.shots[2].id], scene_ids: ['s7'] }, 409],
        [{ canvas_revision: prior.revision, shot_ids: [] }, 422],
      ]) {
        const invalid = await page.request.post(endpoint + '/apply-dynamic' + query, { headers: headers(), data: { ...request, request_id: crypto.randomUUID(), ...patch } })
        assert.equal(invalid.status(), status, await invalid.text())
      }
      await area.getByRole('button', { name: '取消预览' }).click()
      assert.deepEqual(await read(canvas), prior)
      await area.getByLabel('应用范围').selectOption('scene:s7')
      await expand.check()
      assert.ok(await area.getByRole('button', { name: '确认动态文字' }).isEnabled())
      assert.equal((await apply()).dynamic_requirements[plan.shots[2].id].direction, '走廊暖黄光')
      assert.deepEqual(request.scene_ids, ['s7', 's8'])
      await area.getByLabel('应用范围').selectOption('future')
      assert.equal((await apply()).dynamic_requirements[plan.shots[3].id].direction, '走廊暖黄光')
      assert.deepEqual(request.scene_ids, ['s9'])
      assert.deepEqual(await inputs(), [cold[0], '原文。走廊暖黄光'])
      await area.getByLabel('应用范围').selectOption('shot:' + plan.shots[0].id)
      await apply()
      assert.deepEqual(await inputs(), ['原文。走廊暖黄光', '原文。走廊暖黄光'])
      await area.getByLabel('应用范围').selectOption('all')
      assert.ok(await area.getByRole('button', { name: '确认动态文字' }).isDisabled())
      await click('收起设计差异')
      base.edit_token = request.edit_token
      await save({ direction: { ...plan.direction, shared: [{ targets, text: '走廊柔光' }] } })
      await click('查看设计差异')
      await area.getByLabel('应用范围').selectOption('all')
      await apply()
      assert.equal(request.shot_ids.length, 4)
      assert.deepEqual(await inputs(), ['原文。走廊柔光', '原文。走廊柔光'])
      const batch = await read(canvas)
      const manual = structuredClone(batch.document)
      const protectedShot = plan.shots[0].id
      manual.dynamic_requirements[protectedShot].direction = '手写蓝光'
      manual.cards.push({ type: 'content.text', type_version: 1, id: 'notes', text: '非本次交付' })
      await read(canvas, { request_id: crypto.randomUUID(), expected_revision: batch.revision, document: manual }, 'PUT')
      const { receipt, after } = await undo(batch, await read(canvas))
      assert.deepEqual(receipt.restored.sort(), plan.shots.slice(1).map(s => s.id).sort())
      assert.equal(receipt.skipped.length, 1)
      assert.ok(receipt.skipped[0].includes(protectedShot))
      assert.deepEqual(await inputs(), ['原文。手写蓝光', '原文。走廊暖黄光'])
      for (const shot of plan.shots.slice(1)) manual.dynamic_requirements[shot.id].direction = '走廊暖黄光'
      assert.deepEqual(after.document, manual)
      assert.deepEqual((await read(history)).runs, runs)
      assert.deepEqual(await read(endpoint), plan)
      assert.deepEqual(await read(file), usages)
      await verifyIdle()
      break journey
    }
    const edit = async value => {
      await openCanvasCard(page, first.card_id)
      await click('当前画布设计')
      await click(initial.document.cards.find(c => c.id === first.card_id).name + ' · 局部例外')
      await page.getByLabel('设计要求', { exact: true }).fill(value)
      await click('预览影响')
      await click('采用设计')
      await click('完成')
      await closeCanvasDetails(page)
      await click('保存画布')
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    }
    await edit('固定远景')
    const prior = await read(canvas)
    await page.goto(url + '&canvases=' + id)
    await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: plan.name, exact: true }) })
      .getByRole('button', { name: '拍摄设计' }).click()
    await select(7)
    await select(8)
    const extra = await submit('加入原画布', 'add-shots')
    const current = await read(canvas)
    const fixed = current.document.fixed_source
    assert.deepEqual(fixed.shared_designs, initial.document.fixed_source.shared_designs)
    for (const row of first.added) assert.deepEqual(fixed.shot_basis[row.card_id], initial.document.fixed_source.shot_basis[row.card_id])
    assert.deepEqual(current.document.cards.slice(0, prior.document.cards.length), prior.document.cards)
    assert.deepEqual(fixed.shot_basis[extra.card_id].items, { a7: '敲门 7' })
    assert.equal(JSON.stringify(fixed).split('摄影沿墙跟拍').length, 2)
    await preview.getByText(/打开对应镜头/).first().click()
    await page.waitForURL('**/canvases/' + first.canvas_id + '?card=*')
    await closeCanvasDetails(page)
    await edit('低机位')
    await page.reload()
    await openCanvasCard(page, extra.card_id)
    await closeCanvasDetails(page)
    for (const name of ['经典深色', '雾蓝纯色', '雾蓝微渐变']) {
      await page.getByRole('button', { name: '画布配色', exact: true }).press('Enter')
      await page.getByRole('menuitemradio', { name, exact: true }).click()
      await openCanvasCard(page, extra.card_id)
      await click('当前画布设计')
      const dialog = page.getByRole('dialog', { name: '当前画布设计' })
      assert.match(await dialog.innerText(), /第 2 批/)
      assert.match(await dialog.innerText(), /在门前停下/)
      await dialog.getByLabel('设计要求', { exact: true }).click({ trial: true })
      await page.screenshot({ path: output + '/' + name + '.png', animations: 'disabled' })
      await click('完成')
      await closeCanvasDetails(page)
    }
    await openCanvasCard(page, extra.card_id)
    await click('当前画布设计')
    const modal = page.getByRole('dialog', { name: '当前画布设计' })
    await click('画布共同要求')
    assert.match(await modal.innerText(), /第 1 批.*走廊两侧.*低机位/s)
    await page.setViewportSize({ width: 390, height: 844 })
    await modal.getByText('第 7 场', { exact: true }).first().click()
    assert.match(await modal.innerText(), /摄影沿墙跟拍/)
    assert.match(await modal.innerText(), /走廊s7/)
    assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.screenshot({ path: output + '/narrow.png', animations: 'disabled' })
    await modal.getByText('第 8 场', { exact: true }).first().click()
    assert.doesNotMatch(await modal.innerText(), /摄影沿墙跟拍|走廊两侧/)
    const final = await read(canvas)
    assert.equal(final.document.cards.find(c => c.id === first.card_id).design_exceptions.cinematography, '低机位')
    assert.deepEqual(final.document.fixed_source, fixed)
    assert.deepEqual(await read(endpoint), { ...plan, first_delivery: first, additions: [extra] })
    assert.deepEqual((await read(history)).runs, runs)
    assert.deepEqual(await read(file), usages)
    await verifyIdle()
    console.log(id, plan.id, first, extra, final.revision, file_id, before.analysis_calls.length, before.media_calls.length)
    break journey
  }
  if (naming) {
    const select = n => page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
    const submit = async (name, action) => {
      const pending = page.waitForResponse(r => r.url().includes('/' + action + '?'))
      await click(name)
      const response = await pending
      assert.ok(response.ok(), await response.text())
      return (await response.json()).data
    }
    await click(base.name)
    await select(3)
    const first = await submit('交付并打开新画布', 'first-delivery')
    await page.waitForURL('**/canvases/' + first.canvas_id)
    const canvas = studio + '/generation-canvases/' + first.canvas_id + query
    const people = doc => doc.cards.filter(c => c.type === 'content.character')
    const initial = (await read(canvas)).document
    assert.deepEqual(people(initial).map(c => c.name), ['林渡'])
    const [adult] = people(initial)
    const card = page.locator('article[data-card-id="' + adult.id + '"]')
    await card.getByRole('button', { name: '林渡', exact: true }).click()
    const title = card.getByLabel('卡片名称')
    await title.fill('雨夜店主')
    await title.press('Enter')
    await click('保存画布')
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    const renamed = await read(canvas)
    assert.equal(renamed.document.display_titles['card:' + adult.id], '雨夜店主')
    if (pairDelete) {
      await send(canvas, { request_id: crypto.randomUUID(), expected_revision: renamed.revision,
        document: { ...renamed.document, cards: [...renamed.document.cards, { ...shot, name: '雨中补拍' }] } }, 'PUT')
      await send(path + '/canvases/' + trial.id + '/name' + query, { expected_revision: original.revision, name: base.name }, 'PATCH')
      const other = await read(trialUrl)
      const pair = await read(canvas)
      const plan = await read(target)
      const preview = await read(target + '/discard-preview')
      assert.equal(preview.canvas.id, first.canvas_id)
      assert.equal((await page.request.delete(canvas + '&expected_revision=' + pair.revision)).status(), 409)
      assert.equal((await page.request.delete(path + '/canvases/' + first.canvas_id + query + '&expected_revision=' + pair.revision)).status(), 409)
      assert.equal((await page.request.delete(target + '?token=' + preview.token)).status(), 409)
      console.log(id, first, preview)
      await page.goto(url + '&canvases=' + id)
      const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: '拍摄设计' }) })
      const dialog = page.getByRole('dialog', { name: '删除整套作品' })
      const check = async () => {
        await dialog.getByText(/雨夜店主/).first().waitFor({ timeout: 5000 })
        const text = await dialog.innerText()
        for (const label of ['雨夜店主', '雨中补拍', '留存8', '独立补拍', '未交付', file_id.slice(0, 8)]) assert.ok(text.includes(label), text)
      }
      await row.getByRole('button', { name: '拍摄设计' }).click({ timeout: 5000 })
      await click('删除方案与画布')
      await check()
      await dialog.getByRole('button', { name: /取\s*消/ }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(await read(target), plan)
      assert.deepEqual(await read(canvas), pair)
      await send(controls, { subject: ['default', 'admin'], denied_actions: ['delete'] })
      const remove = token => page.request.delete(target + '?token=' + token + '&canvas_id=' + first.canvas_id)
      assert.equal((await remove(preview.token)).status(), 403)
      await send(controls, { subject: ['default', 'admin'] })
      const uses = await read(file)
      assert.equal((await remove(preview.token)).status(), 500)
      assert.deepEqual(await read(target), plan)
      assert.deepEqual(await read(canvas), pair)
      assert.deepEqual(await read(file), uses)
      await send(canvas, { request_id: crypto.randomUUID(), expected_revision: pair.revision,
        document: { ...pair.document, cards: [...pair.document.cards, { ...shot, id: 'again', name: '新增补拍' }] } }, 'PUT')
      assert.equal((await remove(preview.token)).status(), 409)
      assert.deepEqual(await read(target), plan)
      assert.equal((await read(canvas)).revision, pair.revision + 1)
      await page.reload()
      await row.getByRole('button', { name: /更多/ }).click()
      await page.getByRole('menuitem', { name: '删除画布与方案' }).click()
      await check()
      assert.match(await dialog.innerText(), /新增补拍/)
      const deleted = page.waitForResponse(r => r.url().includes('/shooting-plans/' + batch.id + '?') && r.request().method() === 'DELETE')
      await click('确认整套删除')
      assert.ok((await deleted).ok(), await (await deleted).text())
      await row.waitFor({ state: 'hidden', timeout: 5000 })
      const fresh = await device()
      for (const endpoint of [target, canvas]) assert.equal((await fresh.request.get(endpoint)).status(), 404)
      assert.deepEqual(await read(trialUrl), other)
      assert.equal((await read(file)).plan_locations.length, 0)
      assert.equal((await read(file)).canvas_locations.length, 0)
      await fresh.goto(url + '&canvases=' + id)
      await fresh.getByRole('link', { name: base.name, exact: true }).waitFor()
      assert.equal((await read(path + '/canvases' + query)).pagination.total, 1)
      const summary = await read(path)
      assert.equal(summary.canvas_count, 1)
      assert.equal(summary.undelivered_count, 2)
      await verifyIdle()
      console.log('成对删除', preview.token, other.id, file_id, before.analysis_calls.length, tasks.items.length)
      break journey
    }
    await page.goto(url + '&canvases=' + id)
    await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: base.name, exact: true }) })
      .getByRole('button', { name: '拍摄设计' }).click()
    await select(1)
    const pending = page.waitForRequest(r => r.url().includes('/add-shots?'))
    const extra = await submit('加入原画布', 'add-shots')
    const final = await read(canvas)
    assert.equal(final.revision, renamed.revision + 1)
    assert.deepEqual(people(final.document).map(c => c.name), ['林渡', '林渡-少年', '林渡（2）', '林渡（3）', '守门人'])
    assert.deepEqual(final.document.display_titles, renamed.document.display_titles)
    assert.deepEqual(people(final.document)[0], people(renamed.document)[0])
    const basis = final.document.fixed_source.shot_basis
    assert.deepEqual(basis[first.card_id], initial.fixed_source.shot_basis[first.card_id])
    const appearances = row => basis[row.card_id].appearances.filter(a => a.object_id === 'script:person')
    const [guest] = appearances(first)
    const [owner, young, plain] = appearances(extra)
    assert.deepEqual([guest.card_id, guest.name, guest.variation, guest.reference_file_id], [adult.id, '来客', '衣服已干', file_id])
    assert.deepEqual([owner.card_id, owner.name, owner.variation], [adult.id, '店主', '衣摆与雨幕混在一起'])
    assert.deepEqual([young.card_id, plain.card_id], people(final.document).slice(1, 3).map(c => c.id))
    const replay = await page.request.post((await pending).url(), { data: (await pending).postDataJSON() })
    assert.deepEqual((await replay.json()).data, extra)
    await page.getByRole('region', { name: '交付准备预览' }).getByText(/打开对应镜头/).first().click()
    await page.waitForURL('**/canvases/' + first.canvas_id + '?card=*')
    await card.getByRole('button', { name: '雨夜店主', exact: true }).waitFor()
    assert.deepEqual(await read(canvas), final)
    assert.deepEqual(await read(target), { ...batch, first_delivery: first, additions: [extra] })
    const used = await read(file)
    assert.deepEqual(used.plan_locations, usages.plan_locations)
    assert.deepEqual(used.canvas_locations.map(row => row.card_id), [first.card_id])
    assert.deepEqual((await read(studio + '/generation-canvases/' + first.canvas_id + '/runtime' + query)).runs, [])
    await verifyIdle()
    console.log(id, batch.id, batch.revision, first, extra, adult.id, file_id, final.revision, before.analysis_calls.length, before.media_calls.length)
    break journey
  }
  const editor = () => page.waitForRequest(r => r.url().includes(batch.id + '/editor') && r.postDataJSON()?.action === 'open')
  const opening = editor()
  await click(base.name)
  if (limited) await prepareLimited()
  for (const n of [1, 3, 5, 8]) await page.getByLabel('本次工作第 ' + n + ' 场', { exact: true }).check()
  for (const n of [1, 3]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
  await page.getByLabel('仅查阅第 2 场', { exact: true }).check()
  const delivery = page.getByRole('region', { name: '交付准备预览' })
  if (pendingWork) {
    await page.getByLabel('拟交付第 5 场', { exact: true }).check()
    if (mixedFirst) {
      const yard = page.getByLabel('拟交付第 1 场', { exact: true })
      await yard.uncheck()
      assert.match(await delivery.innerText(), /没有可独立交付的镜头/)
      assert.equal(await delivery.getByRole('button', { name: '交付并打开新画布' }).count(), 0)
      assert.deepEqual(await read(studio + '/generation-canvases'), canvases)
      await yard.check()
      if (prepareMixed) await page.getByLabel('本次工作第 10 场', { exact: true }).check()
      await page.getByLabel('本次工作第 9 场', { exact: true }).check()
      await page.getByLabel('拟交付第 9 场', { exact: true }).check()
      await page.getByLabel('拟交付第 8 场', { exact: true }).check()
    }
    if (taskFocus) {
      await click('查看设计进度')
      await page.getByRole('region', { name: '设计进度' }).locator('article').filter({ hasText: correction.slice(0, 8) }).waitFor()
      await click('收起设计进度')
    }
    const preview = await delivery.innerText()
    if (mixedFirst) {
      assert.match(preview, /拟新增 3 镜/)
      assert.match(preview, /0–2 秒 · 已有正文 · story-video-model · 生成 5 秒/)
      assert.match(preview, /2–4 秒 · 缺正文，请编写 · story-video-model · 生成 5 秒 · 待素材 · 等待人工选帧/)
      assert.match(preview, /纯声音 · 门外雨声 · 仅说明/)
      assert.match(preview, /远景 · 已有正文/)
      assert.ok(preview.includes('复用原件 · ' + file_id))
    } else assert.match(preview, /拟新增 1 镜/)
    assert.match(preview, /只交付正式镜头.*候选.*设计进度/)
    const draft = await result(candidate)
    const pendingChoice = await result(correction)
    const wait = await result(waiting)
    assert.equal(wait.stage, 'waiting_plan_storyboard')
    assert.equal(draft.result.shots[0].picture, '晨光下空厂')
    const active = await result(running)
    assert.equal(active.status, shootMixed ? 'succeeded' : 'running')
    if (mixedFirst) {
      verifyTraffic(await read(controls))
      assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), taskIds(tasks))
    } else before = await read(controls)
    const delivered = page.waitForResponse(r => r.url().includes('/first-delivery?'))
    await click('交付并打开新画布')
    const response = await delivered
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    assert.deepEqual(receipt.added.map(row => row.scene_id), mixedFirst ? ['yard', 's8', 's9'] : ['yard'])
    assert.deepEqual(receipt.omitted.map(row => row.reason), ['等待前场分镜', '镜头存在冲突', ...(mixedFirst && !prepareMixed ? [] : ['本批未选'])])
    await page.waitForURL('**/canvases/' + receipt.canvas_id)
    const canvasPath = studio + '/generation-canvases/' + receipt.canvas_id + query
    const canvas = await read(canvasPath)
    const cards = canvas.document.cards
    assert.deepEqual(cards.filter(c => c.type === 'direction.shot').map(c => c.id), receipt.added.map(row => row.card_id))
    if (!mixedFirst) assert.doesNotMatch(JSON.stringify(canvas.document), /留存8/)
    if (mixedFirst) {
      const [design, mixed, complete] = receipt.added.map(row => cards.find(c => c.id === row.card_id))
      if (crossFiles) {
        await send(controls, { report_mode: '' })
        await until(running, 'succeeded')
        await send(api + '/api/v1/film/tasks/' + waiting + '/cancel', {})
        await until(waiting, 'cancelled')
        before = await read(controls)
        const { crossProjectUses } = await import('./crossProjectUses.mjs')
        await crossProjectUses({ page, origin, studio, send, read, verifyTraffic, controls, canvasPath, canvas, mixed, target })
        break journey
      }
      assert.deepEqual(design.productions ?? [], [])
      assert.equal(mixed.productions.length, 3)
      assert.equal(complete.productions.length, 1)
      const basis = canvas.document.fixed_source.shot_basis[mixed.id]
      assert.deepEqual(basis.incoming_bridges, { back: { kind: 'manual' } })
      assert.deepEqual(basis.still_positions, batch.still_positions.filter(row => row.shot_id === batch.shots[3].id))
      const model = (shot, key) => cards.find(c => c.id === shot.productions.find(p => p.position_id === key).model_card_id)
      assert.equal(batch.position_prompts.length, 3)
      assert.deepEqual(mixed.production_positions.filter(row => row.purpose === 'segment').map(row => row.use_seconds), [2, 2])
      assert.equal(mixed.production_positions.find(row => row.position_id === 'sound').intent, '门外雨声')
      for (const prompt of batch.position_prompts) {
        const card = model(prompt.shot_id === batch.shots[4].id ? complete : mixed, prompt.position_id)
        assert.equal(card.prompt.segments[0].text, prompt.text)
      }
      assert.deepEqual(model(mixed, 'back').prompt.segments, [])
      for (const row of batch.video_positions) {
        const card = model(mixed, row.position.position_id)
        assert.equal(card.type, 'model.video')
        assert.equal(card.model_id, row.model_id)
        for (const key of ['seconds', 'resolution', 'ratio']) assert.equal(card.config[key], row[key])
        assert.deepEqual(card.input_bindings, [])
      }
      assert.equal(cards.filter(c => c.type === 'model.image').length, 2)
      const originals = cards.filter(c => c.type === 'content.image')
      assert.deepEqual(originals.map(c => c.file_id), [file_id])
      assert.deepEqual(mixed.production_positions.find(p => p.position_id === batch.still_positions[1].position.position_id).external_sources,
        [{ card_id: originals[0].id, file_id }])
      const used = await read(file)
      assert.deepEqual(used.plan_locations, usages.plan_locations)
      assert.ok(used.canvas_locations.some(row => row.canvas_id === canvas.id && row.card_id === originals[0].id))
      usages = used
      await page.reload()
      await page.getByRole('button', { name: '画布配色', exact: true }).waitFor({ timeout: 10000 })
      assert.deepEqual(await read(canvasPath), canvas)
      assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, [])
      console.log(batch.id, batch.revision, canvas.id, canvas.revision, originals[0].id, mixed.productions, complete.productions)
    }
    assert.match(JSON.stringify(canvas.document), /场景1/)
    assert.doesNotMatch(JSON.stringify(canvas.document), /晨光下空厂|汽笛渐弱|场景5|场景3/)
    const held = await result(running)
    assert.equal(held.status, active.status)
    assert.deepEqual(held.metadata, active.metadata)
    assert.equal(held.usage.plan.requests, active.usage.plan.requests)
    verifyTraffic(await read(controls))
    if (prepareMixed) {
      assert.deepEqual(receipt.omitted.map(row => row.shot_id), [1, 2, 5].map(i => batch.shots[i].id))
      assert.doesNotMatch(JSON.stringify(canvas.document), /未选仓库/)
      assert.equal(cards.filter(card => card.type.startsWith('model.')).length, 4)
      if (shootMixed) {
        const { shootDelivered } = await import('./shootMixed.mjs')
        const context = { page, list: url + '&canvases=' + id, canvas, read, studio, query, fixture,
          controls, verifyTraffic, taskIds, tasks, api, candidate, correction, waiting }
        if (scriptCopy) {
          const { shootCopy } = await import('./shootCopy.mjs')
          await shootCopy({ ...context, resumeProduction, prepareLimited: limited && prepareLimited }, { path, send, click, batch, file, target, receipt, trial, image, url, id, before })
        } else if (latePrompt) {
          const prompt = await assistant.exercise(context)
          await shootDelivered({ ...context, canvas: await read(canvasPath), prompt, gatePrompt: '院门近景' })
          assistant.verify()
        } else if (originalScope) {
          const { checkOriginalScope } = await import('./originalScope.mjs')
          await checkOriginalScope(context, { originalSheet, originalClaim, output, send, receipt, canvasPath, made: await shootDelivered(context) })
        } else await shootDelivered(context)
      } else {
        const { prepareDelivered } = await import('./prepareDelivered.mjs')
        await prepareDelivered(page, url + '&canvases=' + id, canvas, () => read(canvasPath))
        if (assistant) await assistant.exercise(page, () => read(canvasPath))
        verifyTraffic(await read(controls))
        assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), taskIds(tasks))
        assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, [])
      }
      assert.deepEqual(await read(trialUrl), scriptCopy ? { ...original, source_changed: true } : original)
      if (!resumeProduction) assert.deepEqual(await read(target), { ...batch, first_delivery: receipt })
      for (const previous of [draft, pendingChoice, wait, held]) {
        const current = await result(previous.task_id)
        for (const key of ['stage', 'status', 'metadata', 'result']) assert.deepEqual(current[key], previous[key])
      }
      const counts = Object.fromEntries(['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'media_calls', 'video_posts',
        'video_queries', 'video_downloads'].map(key => [key, before[key]?.length ?? '未知']))
      console.log(receipt, taskIds(tasks), counts)
      break journey
    }
    const panel = page.getByRole('region', { name: '设计进度' })
    const openTask = async task => {
      await page.goto(url + '&canvases=' + id)
      await page.getByRole('button', { name: '任务中心', exact: true }).press('Enter')
      await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).press('Enter')
      await page.getByRole('dialog', { name: '任务历史' }).locator('[data-row-key="' + task + '"]')
        .getByText('查看', { exact: true }).click({ timeout: 5000 })
      await panel.locator('article:focus').filter({ hasText: task.slice(0, 8) }).waitFor({ timeout: 5000 })
    }
    if (taskFocus) {
      await openTask(correction)
      const reason = panel.getByLabel('取舍原因')
      await reason.click()
      await reason.fill('保留原始取舍')
      await page.keyboard.press('Shift+ArrowLeft')
      const selection = () => reason.evaluate(el => [el === document.activeElement, el.value, el.selectionStart, el.selectionEnd,
        el.getBoundingClientRect().top, document.elementFromPoint(el.getBoundingClientRect().left + 5, el.getBoundingClientRect().top + 5) === el])
      const editing = await selection()
      assert.ok(editing[0] && editing[5] && editing[3] > editing[2])
      await send(controls, { report_mode: '' })
      const notice = page.getByText('专业设计有更新', { exact: true })
      await notice.first().waitFor({ timeout: 12000 })
      await until(following, 'succeeded')
      await panel.locator('article').filter({ hasText: following.slice(0, 8) }).filter({ hasText: '待审' }).waitFor()
      assert.equal(await notice.count(), 1)
      assert.deepEqual(await selection(), editing)
      console.log('通知', following, editing)
      await notice.waitFor({ state: 'hidden' })
      assert.deepEqual(await selection(), editing)
      await click('返回画布列表')
      await panel.waitFor({ state: 'hidden' })
    } else await send(controls, { report_mode: '' })
    const late = await until(running, 'succeeded')
    assert.equal(late.metadata.target, 's7')
    await openTask(running)
    if (taskFocus) {
      const scope = page.getByLabel('本次工作第 1 场', { exact: true })
      await scope.check()
      await panel.getByRole('button', { name: '临时查看任务所在场次' }).click({ timeout: 4000 })
      await panel.locator('article:focus').filter({ hasText: running.slice(0, 8) }).waitFor({ timeout: 4000 })
      assert.ok(await scope.isChecked())
      assert.ok(!await page.getByLabel('本次工作第 7 场', { exact: true }).isChecked())
      await scope.uncheck()
    }
    await panel.getByRole('button', { name: '撤销等待授权' }).waitFor({ timeout: 5000 })
    assert.match(await panel.locator('article').filter({ hasText: candidate.slice(0, 8) }).innerText({ timeout: 5000 }), /待审/)
    // 方案累计用量随原任务继续执行增长，逐任务核对原执行阶段和答复。
    for (const previous of [draft, pendingChoice, wait]) {
      const current = await result(previous.task_id)
      for (const key of ['stage', 'status', 'metadata', 'result']) assert.deepEqual(current[key], previous[key])
      assert.deepEqual(current.usage?.stages, previous.usage?.stages)
      if (previous.usage) assert.deepEqual(current.usage.plan, late.usage.plan)
    }
    assert.deepEqual(await read(target), { ...batch, first_delivery: receipt })
    assert.deepEqual(await read(canvasPath), canvas)
    const after = await read(controls)
    assert.ok([7, ...(taskFocus ? [8] : [])].includes(before.direction_calls.length))
    assert.equal(after.direction_calls.length, taskFocus ? 12 : 9)
    assert.equal(late.usage.plan.requests, after.direction_calls.length)
    verifyTraffic(after, ['direction_calls'])
    assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), taskIds(tasks))
    assert.deepEqual(await read(trialUrl), original)
    assert.deepEqual(await read(file), usages)
    console.log(receipt, file_id, candidate, correction, waiting, running, draft.usage.plan, late.usage.plan,
      tasks.items.length, before.analysis_calls.length, before.media_calls.length, before.direction_calls.length, after.direction_calls.length)
    await panel.getByLabel('取舍原因').fill('等待声场核对', { timeout: 5000 })
    await panel.getByRole('button', { name: '暂缓修正' }).click({ timeout: 5000 })
    await panel.getByText('已暂缓 · 等待声场核对').waitFor({ timeout: 5000 })
    assert.equal((await result(correction)).metadata.choice.action, 'defer')
    if (taskFocus) {
      await click('返回画布列表')
      await panel.waitFor({ state: 'hidden' })
      await openTask(correction)
      await panel.locator('article:focus').getByText('已暂缓 · 等待声场核对').waitFor()
      const taskUrl = page.url()
      const filter = page.getByLabel('按剧本位置查镜头')
      await filter.selectOption('a5')
      await page.getByRole('region', { name: '分镜规则核对' }).locator('summary').click()
      const issue = page.getByRole('region', { name: '分镜规则核对' }).getByRole('button', { name: '定位第 3 镜' }).first()
      await issue.click({ timeout: 4000 })
      await page.locator('article:focus').filter({ hasText: '场景5' }).waitFor({ timeout: 4000 })
      await click('返回定位处')
      assert.ok(await issue.evaluate(el => el === document.activeElement))
      await click('查看设计差异')
      const comparison = page.getByRole('region', { name: '设计差异' })
      const locate = comparison.getByRole('button', { name: '定位第 1 镜' })
      await locate.click({ timeout: 4000 })
      await page.locator('article:focus').filter({ hasText: '场景1' }).waitFor({ timeout: 4000 })
      await click('返回定位处')
      assert.ok(await locate.evaluate(el => el === document.activeElement))
      assert.equal(await filter.inputValue(), 'a5')
      await click('返回画布列表')
      await panel.waitFor({ state: 'hidden' })
      await send(controls, { subject: ['default', 'producer'] })
      assert.equal((await page.request.get(api + '/api/v1/film/tasks/' + correction + '/result')).status(), 404)
      await page.goto(taskUrl)
      await panel.getByText('任务已删除或无权访问，请在当前方案中重新选择。').waitFor()
      await click('返回画布列表')
      await page.getByRole('button', { name: '拍摄设计', exact: true }).first().waitFor()
      await send(controls, { subject: ['default', 'admin'] })
    }
    assert.deepEqual((await read(target)).shots, batch.shots)
    assert.deepEqual(await read(canvasPath), canvas)
    assert.deepEqual((await read(controls)).direction_calls, after.direction_calls)
    break journey
  }
  if (restore) {
    const select = (n, enabled = true) => page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).setChecked(enabled)
    if (!shrink) await select(1, false)
    await select(3, false)
    await select(8)
    if (recover) {
      const reopen = async (paired = true) => {
        const back = page.getByRole('button', { name: '返回画布列表', exact: true })
        if (await back.isVisible()) {
          await back.click()
          await back.waitFor({ state: 'hidden', timeout: 5000 })
        }
        await page.goto(url + '&canvases=' + id)
        if (!paired) return click(base.name)
        await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: base.name, exact: true }) })
          .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
      }
      let writes = 0
      page.on('request', req => { if (/\/(first-delivery|add-shots)\?/.test(req.url())) writes++ })
      for (const [action, endpoint, scene] of [['交付并打开新画布', 'first-delivery', 8], ['加入原画布', 'add-shots', 1]]) {
        await select(scene)
        await select(5)
        const excluded = page.getByLabel('纳入第 3 镜', { exact: true })
        await excluded.uncheck({ timeout: 5000 })
        const pattern = '**/' + endpoint + '?*'
        const plan = checkState && await read(target)
        const extraFile = studio + '/files/' + extraId
        const usageBefore = checkState && await read(file)
        const extraBefore = checkState && await read(extraFile)
        const list = path + '/canvases' + query
        const count = checkState && (await read(list)).pagination.total
        const old = plan && plan.first_delivery && studio + '/generation-canvases/' + plan.first_delivery.canvas_id + query
        const previous = old && await read(old)
        const stages = permissions ? [scene === 8 ? 'create' : 'update', 'read']
          : rollback ? ['pair', 'canvas', 'usage', 'receipt'] : ['revision']
        for (const stage of stages) {
          if (permissions) await send(controls, { subject: ['default', 'admin'], denied_actions: [stage] })
          else if (rollback) await send(controls, { delivery_fault: stage })
          else await page.route(pattern, route => route.continue({ postData: JSON.stringify({
            ...route.request().postDataJSON(), revision: batch.revision + 100,
          }) }), { times: 1 })
          const rejected = page.waitForResponse(pattern)
          await click(action)
          const response = await rejected
          if (permissions) await send(controls, { subject: ['default', 'admin'], denied_actions: [] })
          assert.equal(response.status(), permissions ? 403 : 409, stage + ' ' + await response.text())
          await page.getByText('交付未生效', { exact: true }).waitFor({ timeout: 5000 })
          if (checkState) {
            const request = response.request().postDataJSON().request_id
            assert.equal((await read(controls)).delivery_fault, undefined)
            assert.equal(await read(target + '/delivery-receipts/' + request + query), null)
            assert.deepEqual(await read(target), plan)
            assert.deepEqual(await read(file), usageBefore)
            assert.deepEqual(await read(extraFile), extraBefore)
            assert.equal((await read(list)).pagination.total, count)
            if (old) assert.deepEqual(await read(old), previous)
            await verifyIdle()
            console.log(endpoint, stage, request, count)
          }
          await reopen(scene !== 8)
          await click('重新核对交付范围')
          assert.ok(await page.getByLabel('拟交付第 5 场', { exact: true }).isChecked({ timeout: 3000 }))
          assert.equal(await excluded.isChecked(), false)
          await select(scene)
          await page.getByText('本窗口正在编辑', { exact: true }).waitFor({ timeout: 5000 })
        }
        const interrupted = page.waitForEvent('requestfailed', req => req.url().includes('/' + endpoint + '?'))
        let receipt
        await page.route(pattern, async route => {
          if (lost) {
            const response = await route.fetch()
            assert.ok(response.ok(), await response.text())
            receipt = (await response.json()).data
          }
          await route.abort()
        }, { times: 1 })
        await click(action)
        const req = await interrupted
        await page.getByRole('button', { name: '核实原交付' }).click({ trial: true })
        if (!lost) {
          await click('核实原交付')
          await page.getByText('尚未查到交付回执', { exact: true }).waitFor({ timeout: 5000 })
          assert.equal(await page.getByRole('button', { name: action }).isEnabled(), false)
          const popup = page.waitForEvent('popup')
          await page.evaluate(() => window.open('about:blank', '_blank') && true)
          const other = await popup
          await other.goto(url + '&canvases=' + id)
          if (scene === 8) await other.getByRole('button', { name: base.name, exact: true }).click()
          else await other.getByRole('listitem').filter({ has: other.getByRole('link', { name: base.name, exact: true }) })
            .getByRole('button', { name: '拍摄设计' }).click()
          await other.getByRole('button', { name: '核实原交付' }).click({ timeout: 8000 })
          await other.getByText('尚未查到交付回执', { exact: true }).waitFor({ timeout: 5000 })
          assert.equal(await other.getByLabel('纳入第 3 镜', { exact: true }).isChecked(), false)
          await other.close()
          // 原请求到达后端前断开。仅由测试传输层延迟送达一次，编辑器不能主动重试。
          receipt = await send(req.url(), req.postDataJSON())
        }
        const canvas = studio + '/generation-canvases/' + receipt.canvas_id
        const saved = await read(canvas + query)
        const formal = await read(target)
        const usage = await read(file)
        if (checkState) {
          assert.deepEqual(receipt.added.map(row => row.scene_id), [scene === 8 ? 's8' : 'yard'])
          assert.equal(receipt.canvas_revision, scene === 8 ? 1 : 2)
          assert.equal(usage.canvas_locations.length, 1)
          assert.equal((await read(extraFile)).canvas_locations.length, previous ? 1 : 0)
          if (previous) {
            assert.deepEqual(usage, usageBefore)
            assert.deepEqual(formal.first_delivery, plan.first_delivery)
            assert.equal(formal.additions.length, 1)
            for (const card of previous.document.cards) assert.deepEqual(saved.document.cards.find(c => c.id === card.id), card)
          }
        }
        await reopen()
        assert.equal(await excluded.isChecked({ timeout: 5000 }), false)
        const lookup = target + '/delivery-receipts/' + req.postDataJSON().request_id + query
        assert.deepEqual(await read(lookup), receipt)
        if (!permissions) assert.equal(await read(lookup.replace(batch.id, empty.id)), null)
        await click('核实原交付')
        await page.getByRole('button', { name: '定位已交付镜头' }).first().waitFor({ timeout: 5000 })
        assert.deepEqual(await read(canvas + query), saved)
        assert.deepEqual(await read(target), formal)
        assert.deepEqual(await read(file), usage)
        assert.deepEqual((await read(canvas + '/runtime' + query)).runs, [])
        await verifyIdle()
        console.log(req.postDataJSON().request_id, receipt, file_id, tasks.items.length, before.analysis_calls.length)
        await page.getByRole('button', { name: '定位已交付镜头' }).first().click()
        await page.waitForURL('**/canvases/' + receipt.canvas_id + '?card=' + receipt.card_id)
        if (scene === 8) await reopen()
      }
      assert.equal(writes, permissions ? 6 : rollback ? 10 : 4)
      if (checkState) {
        const fresh = await device()
        assert.deepEqual(await (await fresh.request.get(studio + '/files/' + extraId + '/download')).body(), Buffer.from(extraImage, 'base64'))
        assert.deepEqual(await (await fresh.request.get(file + '/download')).body(), Buffer.from(image, 'base64'))
      }
      break journey
    }
    const duplicate = suffix => page.waitForRequest(r => r.url().includes(suffix)).then(
      req => page.request.post(req.url(), { headers: headers(), data: req.postDataJSON() }))
    const doubleFirst = retry && duplicate('/first-delivery?')
    const delivered = page.waitForResponse(r => r.url().includes('/first-delivery?'))
    await click('交付并打开新画布')
    const firstResponse = await delivered
    const receipt = (await firstResponse.json()).data
    if (retry) {
      assert.ok(firstResponse.ok())
      assert.deepEqual((await (await doubleFirst).json()).data, receipt)
      assert.ok(firstResponse.request().postDataJSON().request_id)
    }
    const canvasPath = studio + '/generation-canvases/' + receipt.canvas_id + query
    const canvas = () => read(canvasPath)
    const shot = doc => doc.cards.find(c => c.id === receipt.card_id)
    const initial = await canvas()
    const model = initial.document.cards.find(c => c.type === 'model.image')
    if (shrink) {
      assert.equal(receipt.added.length, 2)
      const document = structuredClone(initial.document)
      const retained = receipt.added.find(row => row.scene_id === 's8')
      const owner = document.cards.find(row => row.id === retained.card_id)
      const position = owner.production_positions.find(row => row.external_sources?.length)
      position.selection = { ...position.external_sources[0], modality: 'image' }
      const note = { id: 'note', type: 'model.text', model_id: 'canvas-project-text',
        prompt: { segments: [{ id: 'prompt', kind: 'text', text: '补拍记录' }] } }
      if (inflight) document.cards.push({ id: 'remote', type: 'model.video', model_id: 'story-video-model',
        prompt: { segments: [{ kind: 'text', id: 'day', text: '雨夜' }] },
        config: { seconds: 8, resolution: '720p', ratio: '16:9' } })
      document.cards.push(note)
      document.cards.find(row => row.id === receipt.card_id).productions = [{ model_card_id: note.id, role: 'text' }]
      const extra = crypto.randomUUID()
      document.cards.push({ id: extra, type: 'model.image', prompt: { segments: [{ id: 'p', kind: 'text', text: '独立补拍' }] } })
      owner.productions.push({ ...owner.productions[0], model_card_id: extra })
      await send(canvasPath, { expected_revision: initial.revision, request_id: crypto.randomUUID(), document }, 'PUT')
      await verifyIdle()
      const endpoint = studio + '/generation-canvases/' + receipt.canvas_id
      const preview = await send(endpoint + '/precheck' + query, { card_id: note.id })
      assert.ok(preview.preview_token, JSON.stringify(preview.diagnostics))
      await send(controls, { release: 2 })
      const run = await send(endpoint + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
      const history = async () => (await read(endpoint + '/runtime' + query)).runs
      let runs
      for (let i = 0; i < 120; i++) {
        runs = await history()
        if (runs[0]?.lifecycle === 'finished') break
        await page.waitForTimeout(250)
      }
      assert.equal(runs[0].id, run.run_id)
      assert.ok(runs[0].nodes[0].result_set_id)
      const controlsAfter = await read(controls)
      assert.equal(controlsAfter.calls.length, before.calls.length + 1)
      verifyTraffic(controlsAfter, ['calls'])
      before = controlsAfter
      const withHistory = await read(api + '/api/v1/film/tasks')
      assert.deepEqual(taskIds(withHistory), [...taskIds(tasks), runs[0].nodes[0].task_id].sort())
      tasks = withHistory
      const prepared = await canvas()
      const usage = await read(file)
      const reopenPlan = async () => {
        await page.goto(url + '&canvases=' + id)
        await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: base.name, exact: true }) })
          .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
        await page.getByText('本窗口正在编辑', { exact: true }).waitFor({ timeout: 5000 })
      }
      await reopenPlan()
      await page.getByLabel('纳入第 8 场', { exact: true }).click({ timeout: 5000 })
      const modal = page.getByRole('dialog', { name: '移出第 8 场' })
      await modal.getByText(/停止后续交付/).waitFor({ timeout: 3000 })
      assert.match(await modal.innerText(), /场景8/)
      await click('移出并保留成果')
      const write = async name => {
        const response = page.waitForResponse(r => r.url().endsWith(batch.id) && r.request().method() === 'PUT')
        await click(name)
        const saved = await response
        assert.ok(saved.ok(), await saved.text())
        const plan = await read(target)
        assert.deepEqual((await saved.json()).data, plan)
        assert.deepEqual(plan.first_delivery, receipt)
        assert.deepEqual(await canvas(), prepared)
        assert.deepEqual(await read(file), usage)
        return plan
      }
      const smaller = await write('保存方案')
      assert.ok(!smaller.shooting_order.includes('s8'))
      await page.getByText(/累计交付 2 镜.*停止后续交付 1 镜/).waitFor({ timeout: 4000 })
      const first = page.getByRole('region', { name: '文字分镜' }).getByRole('article').first()
      await first.getByRole('button', { name: '删除镜头', exact: true }).click({ timeout: 5000 })
      assert.match(await first.innerText(), /停止后续交付/)
      const deleted = await write('确认删除镜头')
      assert.ok(!deleted.shots.some(row => row.id === receipt.shot_id))
      await select(5)
      const added = page.waitForResponse(r => r.url().includes('/add-shots?'))
      await click('加入原画布')
      const second = (await (await added).json()).data
      assert.deepEqual(second.added.map(row => row.scene_id), ['s5'])
      await click('返回画布列表')
      await reopenPlan()
      await page.getByText(/累计交付 3 镜.*停止后续交付 2 镜/).waitFor({ timeout: 4000 })
      assert.equal(await page.getByLabel('拟交付第 8 场').count(), 0)
      assert.deepEqual(await read(target), { ...deleted, additions: [second] })
      const final = await canvas()
      assert.equal(final.revision, prepared.revision + 1)
      for (const card of prepared.document.cards) assert.deepEqual(final.document.cards.find(c => c.id === card.id), card)
      assert.deepEqual(await read(file), usage)
      assert.deepEqual(await read(trialUrl), original)
      await verifyIdle()
      assert.deepEqual(await history(), runs)
      if (withdraw) {
        const choose = async cardId => {
          await click('撤下镜卡 ' + cardId)
          const dialog = page.getByRole('dialog', { name: '核对撤下影响' })
          await dialog.getByText(cardId === retained.card_id ? extra : note.id, { exact: false }).first().waitFor({ timeout: 5000 })
          assert.ok((await dialog.innerText()).includes(run.run_id))
          return dialog
        }
        const cancel = await choose(retained.card_id)
        assert.ok((await cancel.innerText()).includes(position.selection.file_id))
        assert.match(await cancel.innerText(), /解除选片/)
        await cancel.getByRole('button', { name: /取.*消/ }).click()
        assert.deepEqual(await read(target), { ...deleted, additions: [second] })
        assert.deepEqual(await read(file), usage)
        assert.deepEqual(await canvas(), final)
        if (inflight) {
          const late = await send(endpoint + '/precheck' + query, { card_id: note.id })
          await send(controls, { release: 0 })
          const delayed = await send(endpoint + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: late.preview_token })
          const lateNode = async () => (await history()).find(row => row.id === delayed.run_id)?.nodes[0]
          for (let i = 0; i < 100 && (await read(controls)).calls.length === before.calls.length; i++) await page.waitForTimeout(100)
          const active = await lateNode()
          assert.equal(active.status, 'running')
          const heldTraffic = await read(controls)
          assert.equal(heldTraffic.calls.length, before.calls.length + 1)
          verifyTraffic(heldTraffic, ['calls'])
          const heldIds = [...taskIds(tasks), active.task_id].sort()
          assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), heldIds)
          const holding = await choose(receipt.card_id)
          assert.ok(await holding.getByRole('button', { name: '确认撤下' }).isDisabled())
          await holding.getByRole('button', { name: /取.*消/ }).click()
          const busy = await read(target + '/discard-preview')
          assert.match(busy.canvas.blocked, /活动/)
          assert.equal((await page.request.delete(target + '?token=' + busy.token + '&canvas_id=' + receipt.canvas_id)).status(), 409)
          assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), heldIds)
          const blockedTraffic = await read(controls)
          verifyTraffic(blockedTraffic, ['calls'])
          assert.deepEqual(blockedTraffic.calls, heldTraffic.calls)
          await send(controls, { release: 2 })
          for (let i = 0; i < 100 && (await lateNode()).status !== 'succeeded'; i++) await page.waitForTimeout(100)
          const completed = await lateNode()
          assert.equal(completed.task_id, active.task_id)
          assert.equal(completed.card_id, note.id)
          assert.ok(completed.result_set_id)
          assert.deepEqual(await canvas(), final)
          console.log(delayed.run_id, completed.task_id, completed.result_set_id)
          if (settled) {
            runs = await history()
            const traffic = await read(controls)
            assert.equal(traffic.calls.length, before.calls.length + 1)
            verifyTraffic(traffic, ['calls'])
            before = traffic
            const current = await read(api + '/api/v1/film/tasks')
            assert.equal(current.items.length, tasks.items.length + 1)
            tasks = current
          } else {
            const dialog = await choose(receipt.card_id)
            const pre = await send(endpoint + '/precheck' + query, { card_id: 'remote' })
            assert.ok(pre.can_run, JSON.stringify(pre.diagnostics))
            await send(controls, { media_submit_reply: 'lost' })
            const { run_id } = await send(endpoint + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: pre.preview_token })
            const wait = async stage => {
              let node
              for (let i = 0; i < 120; i++) {
                node = (await history()).find(row => row.id === run_id)?.nodes[0]
                if (node?.stage === stage) return node
                await page.waitForTimeout(100)
              }
              assert.fail(JSON.stringify(node))
            }
            const unknown = await wait('submission_unknown')
            const pendingIds = [...heldIds, unknown.task_id].sort()
            assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), pendingIds)
            const submitted = await read(controls)
            verifyTraffic(submitted, ['calls', 'media_calls', 'video_posts'])
            assert.deepEqual(submitted.calls, heldTraffic.calls)
            assert.equal(submitted.media_calls.length, before.media_calls.length + 1)
            assert.equal(submitted.video_posts.length, before.video_posts.length + 1)
            before = submitted
            const pending = page.waitForResponse(r => r.url().includes('/withdraw-shot?'))
            await dialog.getByRole('button', { name: '确认撤下' }).click()
            const stale = await pending
            assert.equal(stale.status(), 409)
            const blocked = async () => {
              const preview = await read(target + '/discard-preview')
              console.log(unknown.task_id, run_id, preview.canvas.blocked)
              assert.match(preview.canvas.blocked ?? '', /待核实/)
              const pair = await page.request.delete(target + '?token=' + preview.token + '&canvas_id=' + receipt.canvas_id)
              assert.equal(pair.status(), 409)
              assert.match(await pair.text(), /待核实/)
              const attempt = await page.request.post(stale.url(), { headers: headers(),
                data: { ...stale.request().postDataJSON(), run_ids: [run.run_id, delayed.run_id, run_id] } })
              assert.equal(attempt.status(), 409)
              assert.match(await attempt.text(), /待核实/)
              const review = await choose(receipt.card_id)
              assert.match(await review.innerText(), /待核实/)
              assert.ok(await review.getByRole('button', { name: '确认撤下' }).isDisabled())
              await review.getByRole('button', { name: /取.*消/ }).click()
              assert.deepEqual(await canvas(), final)
              assert.deepEqual(await read(file), usage)
              assert.deepEqual(await read(target), { ...deleted, additions: [second] })
            }
            await blocked()
            await send(endpoint + '/runs/' + run_id + '/cancel' + query, undefined, 'POST')
            const stopped = await wait('tracking_stopped')
            assert.equal(stopped.task_id, unknown.task_id)
            await blocked()
            await send(trialUrl, { request_id: crypto.randomUUID(), expected_revision: original.revision,
              document: { ...original.document, name: '独立继续' } }, 'PUT')
            assert.equal((await read(trialUrl)).document.name, '独立继续')
            const traffic = await read(controls)
            verifyTraffic(traffic)
            assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), pendingIds)
            assert.deepEqual(await lateNode(), completed)
            assert.deepEqual(await wait('tracking_stopped'), stopped)
            console.log(id, receipt, second, file_id, tasks.items.length, traffic.media_calls)
            break journey
          }
        }
        const decision = page.waitForResponse(r => r.url().includes('/withdraw-shot?') && r.request().method() === 'POST')
        await (await choose(receipt.card_id)).getByRole('button', { name: '确认撤下' }).click()
        const result = await decision
        assert.ok(result.ok(), await result.text())
        const after = await canvas()
        assert.equal(after.revision, final.revision + 1)
        assert.deepEqual(after.document.cards, final.document.cards.filter(c => c.id !== receipt.card_id))
        assert.deepEqual(await history(), runs)
        assert.deepEqual(await read(file), usage)
        assert.deepEqual(await read(trialUrl), original)
        const outcome = (await result.json()).data
        assert.equal(outcome.canvas_revision, after.revision)
        assert.deepEqual(outcome.model_ids, [note.id])
        assert.deepEqual(await send(result.url(), result.request().postDataJSON()), outcome)
        assert.deepEqual(await read(target), { ...deleted, additions: [second], withdrawals: [outcome] })
        for (const change of [{ card_id: second.card_id }, { card_id: retained.card_id, run_ids: [] },
          { card_id: retained.card_id, canvas_revision: final.revision }]) {
          const rejected = await page.request.post(result.url(), { headers: headers(),
            data: { ...result.request().postDataJSON(), canvas_revision: after.revision, ...change } })
          assert.equal(rejected.status(), 409)
        }
        assert.deepEqual(await canvas(), after)
        console.log(outcome)
        await click('返回画布列表')
        await reopenPlan()
        await page.getByText('已撤下镜卡 ' + receipt.card_id, { exact: false }).waitFor({ timeout: 5000 })
        await verifyIdle()
        if (settled) {
          await click('返回画布列表')
          const row = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: base.name, exact: true }) })
          await row.getByRole('button', { name: /更多/ }).click({ timeout: 5000 })
          await page.getByRole('menuitem', { name: '删除画布与方案' }).click()
          const removing = page.waitForResponse(r => r.url().includes('/shooting-plans/' + batch.id + '?') && r.request().method() === 'DELETE')
          await click('确认整套删除')
          const removed = await removing
          assert.ok(removed.ok(), await removed.text())
          const fresh = await device()
          for (const resource of [target, canvasPath]) assert.equal((await fresh.request.get(resource)).status(), 404)
          assert.deepEqual(await read(trialUrl), original)
          assert.equal((await read(file)).canvas_locations.length, 0)
          assert.equal((await read(file)).plan_locations.length, 0)
          const traffic = await read(controls)
          verifyTraffic(traffic)
          console.log('删除后', new URL(removed.url()).searchParams.get("token"), (await read(api + '/api/v1/film/tasks')).items.map(item => item.task_id))
        }
      }
      console.log(receipt, second, extra, run.run_id, file_id, tasks.items.length, before.analysis_calls.length, before.media_calls.length)
      break journey
    }
    const remove = async key => {
      const card = page.locator('article[data-card-id="' + key + '"]')
      await page.getByRole('button', { name: '画布成果', exact: true }).waitFor()
      await click('适应全部')
      await card.getByRole('button', { name: '卡片操作', exact: true }).press('Enter')
      await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
      await click('确认删除')
      await click('保存画布')
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    }
    await remove(receipt.card_id)
    const deleted = await canvas()
    assert.ok(!shot(deleted.document))
    assert.deepEqual(deleted.document.cards.find(c => c.id === model.id), model)
    let opened
    const reopen = async () => {
      opened = editor()
      await page.goto(url + '&canvases=' + id)
      await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: base.name, exact: true }) })
        .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
      await select(8)
    }
    await reopen()
    await delivery.getByText(/镜头已移除/).waitFor({ timeout: 5000 })
    await click('保留现状')
    await select(1)
    const doubleAdd = retry && duplicate('/add-shots?')
    const added = page.waitForResponse(r => r.url().includes('/add-shots?'))
    await click('加入原画布')
    assert.ok((await added).ok())
    const supplemented = await canvas()
    assert.ok(!shot(supplemented.document))
    assert.deepEqual(supplemented.document.cards.filter(c => c.type === 'model.image'), [model])
    if (retry) {
      const second = (await (await added).json()).data
      assert.deepEqual((await (await doubleAdd).json()).data, second)
      assert.equal(supplemented.revision, 3)
      const usage = await read(file)
      assert.equal(usage.canvas_locations.filter(row => row.canvas_id === receipt.canvas_id).length, 1)
      const formal = await read(target)
      assert.deepEqual(formal.additions, [second])
      assert.deepEqual(formal.first_delivery, receipt)
      const untouched = await read(emptyPath)
      for (const [response, expected] of [[firstResponse, receipt], [await added, second]]) {
        const body = response.request().postDataJSON()
        assert.ok(body.request_id)
        const endpoint = response.url()
        assert.deepEqual(await send(endpoint, body), expected)
        for (const [url, data] of [[endpoint, { ...body, scene_id: 's5' }],
          [endpoint, { ...body, revision: body.revision + 1 }],
          [endpoint, { ...body, basis_version: '0'.repeat(64) }],
          [endpoint.replace(batch.id, empty.id), body],
          [response === firstResponse ? (await added).url() : firstResponse.url(), body]]) {
          const denied = await page.request.post(url, { data, headers: headers() })
          assert.equal(denied.status(), 409)
          assert.match(await denied.text(), /交付操作/)
        }
        console.log(body.request_id, expected)
      }
      assert.deepEqual(await canvas(), supplemented)
      assert.deepEqual(await read(target), formal)
      assert.deepEqual(await read(emptyPath), untouched)
      assert.deepEqual(await read(file), usage)
      assert.deepEqual((await read(studio + '/generation-canvases/' + receipt.canvas_id + '/runtime' + query)).runs, [])
      await verifyIdle()
      console.log(file_id, usage.canvas_locations, tasks.items.length, before.analysis_calls.length, model.id)
      break journey
    }
    await select(1, false)
    const replay = async () => {
      const before = await canvas()
      assert.deepEqual(await send(firstResponse.url(), firstResponse.request().postDataJSON()), receipt)
      const result = await send(target + '/add-shots' + query, {
        ...firstResponse.request().postDataJSON(), request_id: crypto.randomUUID(), edit_token: (await opened).postDataJSON().edit_token,
      })
      assert.equal(result.card_id, receipt.card_id)
      assert.deepEqual(await canvas(), before)
    }
    const confirm = async name => {
      const done = page.waitForResponse(r => r.url().endsWith(canvasPath.slice(api.length)) && r.request().method() === 'PUT')
      await click(name)
      const response = await done
      assert.ok(response.ok(), await response.text())
      const saved = (await response.json()).data
      const current = await canvas()
      assert.equal(current.revision, saved.revision)
      console.log('恢复回执', saved)
      return current.document
    }
    const restored = await confirm('仅重新加入镜头')
    assert.equal(shot(restored).shot_id, receipt.shot_id)
    assert.equal(restored.cards.length, supplemented.document.cards.length + 1)
    assert.equal(shot(restored).productions?.length ?? 0, 0)
    const far = delivery.getByText(/远景.*已解除来源/).locator('..')
    await replay()
    await far.getByRole('combobox').click({ timeout: 5000 })
    await page.getByRole('option', { name: new RegExp(model.id) }).click()
    const recoveryUrl = url => url.pathname === new URL(canvasPath).pathname
    await page.route(recoveryUrl, route => route.abort(), { times: 1 })
    await click('确认关联已有卡')
    await delivery.getByText('关联或恢复未确认，请核对后重试').waitFor({ timeout: 4000 })
    await far.getByText(new RegExp(model.id)).waitFor()
    let writes = 0
    await page.route(recoveryUrl, route => {
      if (route.request().method() === 'PUT') {
        writes++
        return route.continue()
      }
      return route.abort()
    })
    const linked = await confirm('确认关联已有卡')
    await delivery.getByRole('button', { name: '重新读取画布' }).waitFor()
    assert.equal(await far.getByRole('button', { name: '确认关联已有卡' }).isEnabled(), false)
    await page.unroute(recoveryUrl)
    await click('重新读取画布')
    await delivery.getByRole('button', { name: '确认关联已有卡' }).waitFor({ state: 'hidden' })
    assert.equal(writes, 1)
    assert.deepEqual(shot(linked).productions, shot(initial.document).productions)
    assert.deepEqual(linked.cards.find(c => c.id === model.id), model)
    await click('打开对应镜头 · 第 4 镜')
    await page.waitForURL('**/canvases/' + receipt.canvas_id + '?**')
    await page.goto(page.url().split('?')[0])
    await remove(model.id)
    await reopen()
    await delivery.getByLabel('纳入图片位置 2').uncheck()
    await far.getByText(/远景.*已解除来源/).waitFor({ timeout: 5000 })
    await replay()
    const rebuilt = await confirm('确认新增空白生成卡')
    assert.equal(rebuilt.cards.filter(c => c.type === 'model.image').length, 1)
    assert.notEqual(shot(rebuilt).productions[0].model_card_id, model.id)
    assert.deepEqual((await read(target)).first_delivery, receipt)
    const other = supplemented.document.cards.find(c => c.type === 'direction.shot')
    const rebuiltId = shot(rebuilt).productions[0].model_card_id
    const card = key => page.locator('article[data-card-id="' + key + '"]')
    const visit = async () => {
      await click('打开对应镜头 · 第 4 镜')
      await page.waitForURL('**/canvases/' + receipt.canvas_id + '?**')
      await page.goto(page.url().split('?')[0])
      await card(other.id).waitFor()
      await click('适应全部')
    }
    await visit()
    await card(other.id).locator('[data-connection-side="right"]').dragTo(card(rebuiltId).locator('[data-connection-side="left"]'))
    await page.getByRole('dialog', { name: '转移制作归属' }).getByRole('button', { name: '确认转移' }).click()
    const persist = async () => {
      await click('保存画布')
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      return (await canvas()).document
    }
    const moved = await persist()
    const owner = doc => doc.cards.find(c => c.id === other.id)
    assert.equal(owner(moved).productions[0].model_card_id, rebuiltId)
    assert.equal(shot(moved).production_positions[0].manual_rebuild, true)
    await reopen()
    await replay()
    await select(5)
    const extra = page.waitForResponse(r => r.url().includes('/add-shots?'))
    await click('加入原画布')
    assert.ok((await extra).ok())
    const afterMove = (await canvas()).document
    assert.deepEqual(owner(afterMove), owner(moved))
    assert.deepEqual(shot(afterMove), shot(moved))
    await select(5, false)
    await visit()
    await card(other.id).press('Enter')
    await page.getByRole('button', { name: /^解除制作归属 / }).click()
    await closeCanvasDetails(page)
    const released = await persist()
    assert.equal(owner(released).productions?.length ?? 0, 0)
    assert.deepEqual(released.cards.find(c => c.id === rebuiltId), rebuilt.cards.find(c => c.id === rebuiltId))
    await reopen()
    await replay()
    await far.getByRole('combobox').click()
    await page.getByRole('option', { name: new RegExp(rebuiltId) }).waitFor()
    assert.deepEqual((await read(studio + '/generation-canvases/' + receipt.canvas_id + '/runtime' + query)).runs, [])
    console.log(receipt, model.id, tasks.items.length, other.id, rebuiltId, (await canvas()).revision)
    const after = await read(file)
    assert.deepEqual(after.plan_locations, usages.plan_locations)
    assert.ok(after.canvas_locations.some(row => row.canvas_id === receipt.canvas_id))
    usages = after
  } else if (partial) {
    assert.match(await delivery.innerText(), /拟新增 2 镜/)
    const button = delivery.getByRole('button', { name: '交付并打开新画布' })
    await button.waitFor({ timeout: 3000 })
    const edit_token = (await opening).postDataJSON().edit_token
    const first = { scene_id: 'yard', shot_id: batch.shots[0].id }
    for (const invalid of [first, { scene_id: 'later', shot_id: batch.shots[1].id },
      { scene_id: 's8', shot_id: crypto.randomUUID() }]) {
      const failed = await page.request.post(target + '/first-delivery' + query, { data: {
        edit_token, revision: batch.revision, basis_version: batch.basis_version, ...first, additional: [invalid],
      } })
      assert.equal(failed.status(), 409)
    }
    await click('取消拟交付')
    assert.deepEqual(await read(target), batch)
    assert.deepEqual(await read(studio + '/generation-canvases'), canvases)
    for (const n of [1, 3]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
    const delivered = page.waitForResponse(r => r.url().includes('/first-delivery?'))
    await button.click()
    const response = await delivered
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    assert.deepEqual(receipt.added.map(item => item.scene_id), ['yard', 's3'])
    assert.deepEqual(receipt.omitted.map(item => item.shot_id), batch.shots.slice(2).map(item => item.id))
    assert.ok(receipt.omitted.every(item => item.reason === '本批未选'))
    await page.waitForURL('**/canvases/' + receipt.canvas_id)
    const canvas = await read(studio + '/generation-canvases/' + receipt.canvas_id + query)
    const cards = canvas.document.cards
    assert.deepEqual(cards.filter(c => c.type === 'content.character').map(c => c.name),
      ['阿青-成年', '阿青-少年', '阿青', '阿青（2）', '守门人'])
    assert.deepEqual(cards.filter(c => c.type === 'content.place').map(c => c.name), ['空院', '仓库3'])
    assert.deepEqual(cards.filter(c => c.type === 'content.prop').map(c => c.name), ['怀表'])
    assert.equal(cards.length, 11)
    assert.equal(receipt.basis_version, batch.basis_version)
    const fixed = canvas.document.fixed_source
    const [yard, warehouse] = receipt.added.map(row => fixed.shot_basis[row.card_id].appearances)
    const uses = yard.filter(row => row.object_id === 'script:person')
    assert.equal(new Set(uses.map(row => row.card_id)).size, 3)
    assert.deepEqual(uses.map(row => cards.find(c => c.id === row.card_id).text), ['成年，头戴礼帽', '少年，头戴礼帽', ''])
    const guest = warehouse.find(row => row.object_id === 'script:person')
    assert.equal(guest.card_id, uses[0].card_id)
    assert.equal(guest.name, '来客')
    assert.equal(guest.reference_file_id, file_id)
    // 具体参考随第 3 场正式落到镜头卡。其余补镜与差异查看须保留这次使用。
    const deliveredFile = await read(file)
    assert.deepEqual(deliveredFile.plan_locations, usages.plan_locations)
    assert.equal(deliveredFile.usage_count, usages.usage_count + 1)
    assert.deepEqual(deliveredFile.canvas_locations.map(row => [row.canvas_id, row.card_id]),
      [[receipt.canvas_id, receipt.added[1].card_id]])
    usages = deliveredFile
    assert.equal(guest.variation, '衣服已干')
    assert.equal(uses[0].variation, '衣摆与雨幕混在一起')
    assert.equal(uses[0].name, '店主')
    assert.equal(uses[0].state, '湿衣')
    await page.getByText('场景1', { exact: false }).first().dblclick({ timeout: 15000 })
    await page.locator('summary').filter({ hasText: '交付依据' }).click({ timeout: 4000 })
    const evidence = page.getByRole('region', { name: '交付依据' })
    assert.match(await evidence.innerText(), /店主 · 成年 · 院内 · 湿衣 · 衣摆与雨幕混在一起/)
    assert.doesNotMatch(await evidence.innerText(), /仓库用图|只提及/)
    console.log('跨场形象', receipt.canvas_id, guest.card_id, guest.look_id)
    assert.equal(fixed.shooting_plan_id, batch.id)
    assert.equal(fixed.whole_chapter, true)
    assert.equal(canvas.document.cards.find(c => c.id === fixed.card_id).text, batch.structured_script.source_text)
    assert.equal(Object.keys(fixed.shot_basis).length, 2)
    for (const item of receipt.added) {
      assert.equal(canvas.document.cards.find(c => c.id === item.card_id).shot_id, item.shot_id)
      assert.equal(fixed.shot_basis[item.card_id].scene.id, item.scene_id)
      assert.equal(fixed.shot_basis[item.card_id].shot.id, item.shot_id)
    }
    assert.deepEqual(await read(target), { ...batch, first_delivery: receipt })
    await page.goto(url + '&canvases=' + id)
    if (copyPlan) {
      const sourceUrl = studio + '/generation-canvases/' + receipt.canvas_id + query
      const sourceDoc = structuredClone(canvas.document)
      sourceDoc.cards.push({ ...shot, id: 'manual', name: '原画布手动补镜' })
      await send(sourceUrl, { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document: sourceDoc }, 'PUT')
      let sourceCanvas = await read(sourceUrl)
      assert.ok(sourceCanvas.document.cards.some(c => c.id === 'manual'))
      assert.equal(batch.direction.art.s3.text, '仓库暖黄光')
      assert.ok(!batch.design_reviews.art?.s3)
      scenes[0].items[0].text = '夜幕降临。'
      const latest = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
      const list = url + '&canvases=' + id
      await page.goto(list)
      const dialog = page.getByRole('dialog', { name: '复制拍摄方案' })
      const preview = async (invalid = false) => {
        await click('复制方案 ' + batch.name)
        await dialog.getByLabel('改用当前正式剧本另建').check()
        for (const label of ['专业设计', '制作对象及适用形象', '全部制作对象', '复用第 2 镜', '复用第 4 镜', /图片及外部位置/])
          await dialog.getByLabel(label).check()
        if (invalid) {
          const changed = dialog.getByLabel('复用第 1 镜')
          await changed.check()
          const rejected = page.waitForResponse(r => r.url().includes('/copies?'))
          await click('核对镜头和素材')
          assert.equal((await rejected).status(), 409)
          await dialog.getByText(/请核对目标剧本条目/).waitFor({ timeout: 4000 })
          await changed.uncheck()
        }
        await click('核对镜头和素材')
        await dialog.getByText('剧本条目和已选素材核对通过').waitFor({ timeout: 5000 })
      }
      await preview(true)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(await read(file), usages)
      assert.deepEqual(await read(target), { ...batch, first_delivery: receipt })
      await preview()
      if (fileExit) {
        const created = page.waitForResponse(r => r.url().endsWith('/copies'))
        await click('创建副本')
        const draft = (await (await created).json()).data
        const draftPath = path + '/shooting-plans/' + draft.id
        assert.ok(!(await read(draftPath)).first_delivery)
        assert.equal((await read(file)).plan_locations.filter(r => r.plan_id === draft.id).length, 2)
        const released = page.waitForResponse(r => r.url().endsWith('/' + draft.id + '/editor') && r.request().postDataJSON().action === 'release')
        await click('返回画布列表')
        assert.ok((await released).ok())
        await click('放弃方案 ' + draft.name)
        const discarded = page.waitForResponse(r => r.url().includes('/shooting-plans/' + draft.id + '?') && r.request().method() === 'DELETE')
        await click('确认放弃方案')
        assert.ok((await discarded).ok())
        assert.equal((await page.request.get(draftPath)).status(), 404)
        assert.deepEqual(await read(file), usages)
        assert.deepEqual(await read(sourceUrl), sourceCanvas)
        assert.deepEqual(await read(trialUrl), original)
        await verifyIdle()
        console.log('首交前放弃', draft.id, file_id, batch.id, receipt.canvas_id, trial.id)
        await preview()
      }
      const saving = page.waitForResponse(r => r.url().endsWith('/copies'))
      await click('创建副本')
      const copy = (await (await saving).json()).data
      const copiedPath = path + '/shooting-plans/' + copy.id
      assert.deepEqual(await read(copiedPath), copy)
      assert.equal(copy.basis_version, latest.basis_version)
      assert.deepEqual(copy.structured_script, latest.structured_script)
      assert.equal(copy.direction.art.s3.text, '仓库暖黄光')
      assert.deepEqual(copy.shots.map(s => s.intent), ['留存3', '留存8'])
      assert.deepEqual(copy.still_positions, batch.still_positions)
      assert.ok(!copy.first_delivery && !copy.production_history)
      assert.deepEqual(copy.adopted_drafts, {})
      assert.deepEqual((await read(copiedPath + '/discard-preview')).plan.tasks, [])
      assert.deepEqual(copy.position_prompts ?? [], [])
      assert.deepEqual((await read(file)).plan_locations.map(r => r.plan_id).sort(), [batch.id, batch.id, copy.id, copy.id].sort())
      await page.getByLabel('拟交付第 3 场', { exact: true }).check()
      const firstCopy = page.waitForResponse(r => r.url().includes('/first-delivery?'))
      await click('交付并打开新画布')
      const next = (await (await firstCopy).json()).data
      await page.waitForURL('**/canvases/' + next.canvas_id)
      assert.equal(new Set([next.canvas_id, receipt.canvas_id, trial.id]).size, 3)
      const destination = studio + '/generation-canvases/' + next.canvas_id
      const other = await read(destination + query)
      assert.equal(other.document.fixed_source.shooting_plan_id, copy.id)
      assert.ok(other.document.cards.every(row => !sourceCanvas.document.cards.some(c => c.id === row.id)))
      assert.deepEqual((await read(destination + '/runtime' + query)).runs, [])
      assert.deepEqual((await read(file)).canvas_locations.map(row => row.canvas_id).sort(), [receipt.canvas_id, next.canvas_id].sort())
      assert.deepEqual(await read(copiedPath), { ...copy, first_delivery: next })
      const editCamera = async (plan, key, value) => {
        await page.goto(list)
        const row = page.getByRole('listitem').filter({ has: page.locator('a[href$="/canvases/' + key + '"]') })
        await row.getByRole('button', { name: '拍摄设计' }).click()
        await click('编辑摄影方向')
        await page.getByLabel('摄影场次').selectOption('s3')
        await page.getByLabel('本场摄影方向').fill(value)
        const save = page.waitForResponse(r => r.url().includes('/shooting-plans/' + plan.id) && r.request().method() === 'PUT')
        await click('采用摄影方向')
        const response = await save
        assert.ok(response.ok(), await response.text())
        await click('返回画布列表')
      }
      await editCamera(copy, next.canvas_id, '缓慢推进')
      await editCamera(batch, receipt.canvas_id, '俯拍')
      for (const [endpoint, value] of [[target, '俯拍'], [copiedPath, '缓慢推进']]) {
        const detail = await read(endpoint)
        assert.equal(detail.direction.camera.s3.text, value)
      }
      assert.deepEqual(await read(destination + query), other)
      assert.deepEqual(await read(sourceUrl), sourceCanvas)
      assert.deepEqual(await read(trialUrl), original)
      console.log(candidate, before.direction_calls.length)
      console.log(id, batch.id, batch.revision, receipt, copy.id, copy.revision, next, file_id, tasks.items.length, before.analysis_calls.length, before.media_calls.length)
      await verifyIdle()
      if (deleteChapter) {
        const sibling = crypto.randomUUID()
        await send(studio + '/chapters', { id: sibling, project_id: 'canvas-project', index: 3, title: '傍晚', raw_text: '日落。' })
        const kept = await send(studio + '/chapters/' + sibling + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
        const keptUrl = studio + '/generation-canvases/' + kept.id + query
        const doc = structuredClone(kept.document)
        doc.cards.push({ id: 'shared', type: 'content.image', file_id })
        await send(keptUrl, { request_id: crypto.randomUUID(), expected_revision: kept.revision, document: doc }, 'PUT')
        const preserved = await read(keptUrl)
        const used = await read(file)
        await page.goto(url)
        await page.getByRole('button', { name: /清晨 · 编辑章节/ }).click()
        await click('故事理解')
        const dialog = page.getByRole('dialog', { name: '删除章节' })
        const inspect = async () => {
          const response = page.waitForResponse(r => r.url().includes('/deletion-preview'))
          await click('预览删章')
          const preview = (await (await response).json()).data
          await dialog.waitFor({ timeout: 5000 })
          const text = await dialog.innerText()
          for (const label of ['原画布手动补镜', '画布手改', '尚未分镜', '剧本', '共享引用', candidate.slice(0, 8),
            ...[receipt.canvas_id, next.canvas_id, trial.id, file_id].map(key => key.slice(0, 8))]) assert.ok(text.includes(label), text)
          assert.equal(preview.canvases.length, 3)
          assert.equal(preview.plans.length, 4)
          return preview
        }
        const prior = await inspect()
        await dialog.getByRole('button', { name: /取\s*消/ }).click()
        assert.deepEqual(await read(file), used)
        assert.deepEqual(await read(sourceUrl), sourceCanvas)
        const changed = structuredClone(original.document)
        changed.cards[0].name = '更新试拍'
        await send(trialUrl, { request_id: crypto.randomUUID(), expected_revision: original.revision, document: changed }, 'PUT')
        assert.equal((await page.request.post(path + '/deletion', { data: { token: prior.token, settings: [] } })).status(), 409)
        assert.deepEqual(await read(file), used)
        await verifyIdle()
        const current = await inspect()
        assert.notEqual(current.token, prior.token)
        const deleting = page.waitForResponse(r => r.url().endsWith('/deletion'))
        await click('确认删除章节')
        const done = await deleting
        assert.ok(done.ok(), await done.text())
        const fresh = await device()
        const { send: check } = storyboardRequests(fresh, controls)
        for (const endpoint of [path, path + '/history', target, copiedPath, emptyPath, singlePath, sourceUrl, destination + query, trialUrl])
          assert.equal((await fresh.request.get(endpoint)).status(), 404, endpoint)
        assert.deepEqual(await check(keptUrl), preserved)
        const remaining = await check(file)
        assert.deepEqual(remaining.canvas_locations.map(row => row.canvas_id), [kept.id])
        assert.deepEqual(remaining.plan_locations, [])
        assert.deepEqual(remaining.projects, used.projects)
        assert.deepEqual(await (await fresh.request.get(file + '/download')).body(), Buffer.from(image, 'base64'))
        tasks = await check(api + '/api/v1/film/tasks')
        assert.equal(tasks.items.length, 0)
        await verifyIdle()
        console.log('删章', prior.token, current.token, done.status(), sibling, kept.id)
      }
      if (protectCopy) {
        const fresh = await device()
        const { send: check } = storyboardRequests(fresh, controls)
        const kept = await check(copiedPath)
        const source = await check(target)
        const loss = page.getByRole('dialog', { name: '删除整套作品' })
        const inspect = async () => {
          await page.goto(list)
          const row = page.getByRole('listitem').filter({ has: page.locator('a[href$="/canvases/' + receipt.canvas_id + '"]') })
          await row.getByRole('button', { name: /更多/ }).click()
          await page.getByRole('menuitem', { name: '删除画布与方案' }).click()
          await loss.getByText(/原画布手动补镜/).first().waitFor({ timeout: 5000 })
          const text = await loss.innerText()
          assert.ok(text.includes(file_id.slice(0, 8)), text)
        }
        await inspect()
        if (raceFile) {
          const { checkFileCompetition } = await import('./fileCompetition.mjs')
          sourceCanvas = await checkFileCompetition({ page, fresh, check, studio, query, target, sourceUrl, sourceCanvas, file, file_id })
          await verifyIdle()
        }
        const reuse = { id: 'reuse', type: 'content.image', file_id }
        const trialPath = studio + '/generation-canvases/' + trial.id
        const document = structuredClone(original.document)
        document.cards.push(reuse, { id: 'sample', type: 'model.image', model_id: 'story-image-model',
          config: { count: 1, target_ratio: '1:1', resolution_profile: 'standard' },
          prompt: { segments: [{ id: 'body', kind: 'text', text: '仓库试拍' }] },
          input_bindings: [{ id: 'use', input_port: 'image', source: { canvas_id: trial.id, card_id: reuse.id, port_id: 'image', position: 0 } }] })
        document.edges.push({ id: 'link', source_card: reuse.id, source_port: 'image', target_card: 'sample', target_port: 'image' })
        document.input_order.sample = { image: ['link'] }
        await send(trialUrl, { request_id: crypto.randomUUID(), expected_revision: original.revision, document }, 'PUT')
        const precheck = await send(trialPath + '/precheck' + query, { card_id: 'sample' })
        assert.ok(precheck.preview_token, JSON.stringify(precheck.diagnostics))
        if (raceFile) await send(controls, { pause_worker: true })
        const run = await send(trialPath + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: precheck.preview_token })
        if (raceFile) {
          const accepted = await check(file)
          assert.ok(accepted.task_locations.some(t => t.role === 'input' && t.state === 'queued'), JSON.stringify(accepted.task_locations))
          assert.equal((await fresh.request.delete(file + query)).status(), 409)
          assert.deepEqual(await check(file), accepted)
          console.log('受理输入', accepted.task_locations)
          await send(controls, { pause_worker: false })
        }
        const history = trialPath + '/runtime' + query
        let record
        for (let i = 0; i < 120; i++) {
          record = (await check(history)).runs.find(r => r.id === run.run_id)
          if (record?.lifecycle === 'finished') break
          await page.waitForTimeout(250)
        }
        assert.equal(record?.nodes[0].status, 'succeeded', JSON.stringify(record))
        const outputFile = studio + '/files/' + record.nodes[0].outputs[0].file_id
        await send(trialUrl, { request_id: crypto.randomUUID(), expected_revision: (await check(trialUrl)).revision,
          document: { ...original.document, cards: [...original.document.cards, reuse] } }, 'PUT')
        const historical = await check(outputFile)
        assert.equal(historical.usage_status, 'history')
        before = await check(controls)
        tasks = await check(api + '/api/v1/film/tasks')
        console.log('独立试拍受控样本', run.run_id, historical.id, before.media_calls.length, tasks.items.length)
        assert.equal(before.media_calls.length, 1)
        const independent = await check(trialUrl)
        const all = await check(file)
        assert.deepEqual(all.canvas_locations.map(r => r.canvas_id).sort(), [trial.id, receipt.canvas_id, next.canvas_id].sort())
        assert.deepEqual(all.plan_locations.map(r => r.plan_id).sort(), [batch.id, batch.id, copy.id, copy.id].sort())
        assert.deepEqual(Object.keys(all.projects).sort(), ['canvas-project', library].sort())
        assert.ok(all.task_locations.some(t => t.task_id === historical.generation_task_id && t.role === 'input' && t.state === 'history'))
        await loss.getByRole('button', { name: /取\s*消/ }).click()
        await loss.waitFor({ state: 'hidden' })
        const unchanged = async () => {
          assert.deepEqual(await check(target), source)
          assert.deepEqual(await check(sourceUrl), sourceCanvas)
          assert.deepEqual(await check(file), all)
          await verifyIdle()
        }
        await unchanged()
        const preview = await check(target + '/discard-preview')
        const remove = target + '?token=' + preview.token + '&canvas_id=' + receipt.canvas_id
        assert.equal((await page.request.delete(remove)).status(), 500)
        await unchanged()
        await inspect()
        const deleted = page.waitForResponse(r => r.url().includes('/shooting-plans/' + batch.id + '?') && r.request().method() === 'DELETE')
        await click('确认整套删除')
        assert.ok((await deleted).ok(), await (await deleted).text())
        for (const endpoint of [target, sourceUrl]) assert.equal((await fresh.request.get(endpoint)).status(), 404)
        assert.deepEqual(await check(copiedPath), kept)
        assert.deepEqual(await check(destination + query), other)
        assert.deepEqual(await check(trialUrl), independent)
        assert.deepEqual((await check(history)).runs, [record])
        assert.deepEqual(await check(outputFile), historical)
        assert.equal((await page.request.delete(outputFile + query)).status(), 409)
        const remaining = await check(file)
        assert.deepEqual(remaining.projects, all.projects)
        assert.deepEqual(remaining.task_locations, all.task_locations)
        assert.equal(remaining.usage_count, 4)
        assert.deepEqual(remaining.plan_locations, all.plan_locations.filter(r => r.plan_id === copy.id))
        assert.deepEqual(remaining.canvas_locations, all.canvas_locations.filter(r => r.canvas_id !== receipt.canvas_id))
        assert.equal((await page.request.delete(file + query)).status(), 409)
        assert.deepEqual(await check(file), remaining)
        assert.deepEqual(await (await fresh.request.get(file + '/download')).body(), Buffer.from(image, 'base64'))
        await fresh.goto(origin + '/projects/canvas-project?tab=files')
        await fresh.getByRole('button', { name: /预览.*study/ }).waitFor({ timeout: 8000 })
        await send(controls, { subject: ['default', 'artist'], denied_projects: ['canvas-project'] })
        const restricted = await check(file)
        assert.equal(restricted.usage_status, 'unknown')
        assert.equal(restricted.visible_usage_count, 0)
        assert.equal(restricted.usage_count, null)
        assert.deepEqual(Object.keys(restricted.projects), [library])
        assert.equal((await page.request.delete(file + '?project_id=' + library)).status(), 403)
        await send(controls, { subject: ['default', 'admin'] })
        assert.deepEqual(await check(file), remaining)
        await editCamera(copy, next.canvas_id, '跟拍入库')
        assert.equal((await check(copiedPath)).direction.camera.s3.text, '跟拍入库')
        assert.deepEqual(await check(destination + query), other)
        const afterTasks = await check(api + '/api/v1/film/tasks')
        console.log('共享原件', preview.token, remaining.usage_count, tasks.items.map(t => t.task_id), afterTasks.items.map(t => t.task_id))
        assert.deepEqual(afterTasks.items.map(t => t.task_id), tasks.items.map(t => t.task_id).filter(key => key !== candidate))
        tasks = afterTasks
        await verifyIdle(check)
      }
      break journey
    }
    await click(single.name)
    for (const n of [1, 5]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
    if (progress) await delivery.getByLabel('纳入第 3 镜').uncheck()
    await delivery.getByLabel('纳入第 1 镜').uncheck()
    await delivery.getByLabel('纳入第 2 镜').uncheck()
    assert.equal(await button.count(), 0)
    assert.deepEqual(await read(singlePath), single)
    await delivery.getByLabel('纳入第 2 镜').check()
    const saving = page.waitForResponse(r => r.url().includes('/first-delivery?'))
    await button.click()
    const one = (await (await saving).json()).data
    assert.deepEqual(one.added.map(row => row.scene_id), ['s5'])
    await page.waitForURL('**/canvases/' + one.canvas_id)
    assert.deepEqual(await read(singlePath), { ...single, first_delivery: one })
    assert.equal((await read(studio + '/generation-canvases/' + one.canvas_id + query)).document.cards.length, keepCamera ? 4 : 3)
    console.log('单镜首交', single.id, one.canvas_id, one.card_id)
    if (increment) {
      const canvasPath = studio + '/generation-canvases/' + one.canvas_id + query
      const oldCanvas = await read(canvasPath)
      const originalUrl = page.url()
      const box = id => page.locator('article[data-card-id="' + id + '"]').boundingBox({ timeout: 5000 })
      let previous
      if (placement) {
        await box(one.card_id)
        await moveCanvasCard(page, one.card_id, -1300, 340)
        previous = await box(one.card_id)
      }
      const reopen = async () => {
        await page.goto(url + '&canvases=' + id)
        await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: single.name, exact: true }) })
          .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
      }
      const counts = async (done, added) => {
        const summary = (await read(path + '/shooting-plans')).find(plan => plan.id === single.id)
        assert.deepEqual([summary.scene_count, summary.storyboard_scene_count, summary.delivered_scene_count], [20, done, added])
        const chapter = await read(path)
        assert.deepEqual([chapter.canvas_count, chapter.undelivered_count], [3, 1])
      }
      const checkListing = async (done, added) => {
        const listing = page.getByRole('region', { name: '已有画布' })
        const row = listing.getByRole('listitem').filter({ has: page.getByRole('link', { name: single.name, exact: true }) })
        await row.getByRole('button', { name: '拍摄设计' }).waitFor()
        assert.equal(await listing.getByRole('listitem').count(), 3)
        await row.getByText(`共 20 场 · 已完成分镜 ${done} 场 · 已加入画布 ${added} 场`).waitFor({ timeout: 6000 })
        await page.getByRole('region', { name: '尚未交付' }).getByRole('button', { name: empty.name, exact: true }).waitFor()
        await counts(done, added)
      }
      if (progress) {
        await page.goto(url + '&canvases=' + id)
        await checkListing(2, 0)
      }
      const compareScripts = () => page.locator('summary').filter({ hasText: '核对剧本差异' })
      if (oldScript) {
        await send(path, { structured_script: { scenes, objects } }, 'PATCH')
        await reopen()
        await page.getByLabel('拟交付第 1 场', { exact: true }).waitFor()
        assert.equal(await compareScripts().count(), 0)
        await click('返回画布列表')
        scenes[0].participants[0].name = '新掌柜'
        scenes[0].participants[0].object_id = 'other'
        scenes[0].items[0].text = '夜幕降临。'
        scenes[0].items[1].text = '快离开。'
        scenes[0].items.push({ id: 'new', kind: 'action', text: '挥手。' })
        await send(path, { structured_script: { scenes, objects } }, 'PATCH')
      }
      const openingSingle = page.waitForResponse(r => r.url().endsWith(single.id + '/editor') && r.request().postDataJSON()?.action === 'open')
      await reopen()
      if (oldScript) {
        await compareScripts().click({ timeout: 5000 })
        const changes = await page.getByRole('region', { name: '剧本变化' }).innerText()
        assert.match(changes, /另建.*方案/)
        assert.doesNotMatch(changes, /确认同步/)
        const editToken = (await openingSingle).request().postDataJSON().edit_token
        const sync = await page.request.post(singlePath + '/sync', { data: {
          edit_token: editToken, revision: single.revision, confirm: true,
          basis_version: single.basis_version, chapter_version: (await read(path)).basis_version,
        } })
        assert.equal(sync.status(), 409)
        assert.match(await sync.text(), /已固定剧本/)
        const missing = await page.request.put(singlePath, { data: {
          name: single.name, basis_version: single.basis_version, revision: single.revision,
          edit_token: editToken,
          add_shot: { id: crypto.randomUUID(), item_ids: ['new'], intent: '挥手', technique: '平视', picture: '挥手', duration: 4 },
        } })
        assert.equal(missing.status(), 422)
        assert.match(await missing.text(), /拍摄范围内的剧本条目/)
        assert.deepEqual(await read(singlePath), { ...single, first_delivery: one })
        for (const text of ['店主', '新掌柜', '快进来', '快离开']) assert.ok(changes.includes(text), changes)
        assert.equal(await page.getByRole('button', { name: '预览同步' }).count(), 0)
      }
      const select = n => page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
      if (progress) {
        await select(5)
        const position = n => delivery.getByRole('article').filter({ has: page.getByLabel('纳入第 ' + n + ' 镜') })
        assert.match(await position(2).innerText(), /已交付/)
        assert.match(await position(3).innerText(), /未加入画布/)
        await counts(2, 0)
        await click('取消拟交付')
      }
      await select(1)
      const add = delivery.getByRole('button', { name: '加入原画布' })
      await add.waitFor({ timeout: 3000 })
      await click('取消拟交付')
      assert.deepEqual(await read(canvasPath), oldCanvas)
      await select(1)
      if (!oldScript) {
        const editorPath = singlePath + '/editor'
        const expected = (await (await openingSingle).json()).data.version
        const otherToken = crypto.randomUUID()
        assert.ok((await read(editorPath, { edit_token: otherToken, action: 'takeover', expected })).writable)
        const rejected = page.waitForResponse(r => r.url().includes('/add-shots?'))
        const location = page.url()
        await add.click({ timeout: 3000 })
        assert.equal((await rejected).status(), 409)
        await page.getByRole('alert').filter({ hasText: /方案编辑权已变化/ }).waitFor({ timeout: 4000 })
        assert.equal(page.url(), location)
        assert.deepEqual(await read(canvasPath), oldCanvas)
        assert.deepEqual(await read(singlePath), { ...single, first_delivery: one })
        await read(editorPath, { edit_token: otherToken, action: 'release' })
        await reopen()
        await click('重新核对交付范围')
        await page.getByText('交付未生效', { exact: true }).waitFor({ state: 'hidden' })
        await select(1)
      }
      let replay
      const submit = async () => {
        const location = page.url()
        const saving = page.waitForResponse(r => r.url().includes('/add-shots?'))
        await add.click()
        const res = await saving
        assert.ok(res.ok(), await res.text())
        replay = res.request().postDataJSON()
        const result = (await res.json()).data
        assert.equal(result.canvas_id, one.canvas_id)
        await delivery.getByText(/打开对应镜头/).first().waitFor({ timeout: 4000 })
        assert.equal(page.url(), location)
        return result
      }
      const second = await submit()
      assert.equal(second.added[0].shot_id, single.shots[0].id)
      const full = await read(canvasPath)
      assert.deepEqual(full.document.cards.slice(0, oldCanvas.document.cards.length), oldCanvas.document.cards)
      assert.equal(full.document.cards.length, keepCamera ? 9 : 8)
      assert.equal(await add.count(), 0)
      assert.deepEqual(await send(singlePath + '/add-shots' + query, replay), second)
      assert.deepEqual(await read(canvasPath), full)
      assert.deepEqual((await read(singlePath)).additions, [second])
      if (oldScript) {
        const fixed = full.document.fixed_source
        const evidence = fixed.shot_basis[second.card_id]
        assert.equal(second.basis_version, single.basis_version)
        assert.deepEqual(evidence.items, { mist: '清晨，薄雾漫过空院。', line: '快进来。' })
        assert.deepEqual(fixed.shot_basis[one.card_id], oldCanvas.document.fixed_source.shot_basis[one.card_id])
        assert.deepEqual(await read(singlePath), { ...single, first_delivery: one, additions: [second] })
        await click('返回画布列表')
        const preview = async () => {
          await click('预览同步')
          await page.getByRole('dialog', { name: '同步正式剧本' }).waitFor({ timeout: 5000 })
        }
        const confirm = async status => {
          const saving = page.waitForResponse(r => r.url().endsWith(empty.id + '/sync'))
          await click('确认整套同步')
          const res = await saving
          assert.equal(res.status(), status, await res.text())
        }
        await click(empty.name)
        await compareScripts().click()
        await preview()
        await click('取消同步')
        assert.deepEqual(await read(emptyPath), empty)
        await preview()
        scenes[0].location = '山顶'
        const current = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
        await confirm(409)
        await click('取消同步')
        assert.deepEqual(await read(emptyPath), empty)
        await click('返回画布列表')
        await page.goto(url + '&canvases=' + id)
        await click(empty.name)
        await compareScripts().click()
        await preview()
        await confirm(200)
        const synced = await read(emptyPath)
        assert.equal(synced.revision, empty.revision + 1)
        assert.equal(synced.basis_version, current.basis_version)
        assert.deepEqual(synced.structured_script, current.structured_script)
        assert.deepEqual(await read(canvasPath), full)
        assert.deepEqual(await read(file), usages)
        await verifyIdle()
        const currentText = page.locator('summary').filter({ hasText: '查看当前正式剧本' })
        await reopen()
        await compareScripts().click()
        await currentText.click({ timeout: 3000 })
        assert.match(await currentText.locator('..').innerText(), /新掌柜.*快离开。.*敲门 20/s)
        console.log('换稿', (await saving).request().postDataJSON().request_id, replay.request_id, id, empty.id, synced.revision, single.basis_version, current.basis_version,
          second.card_id, full.revision, file_id, before.analysis_calls.length, before.media_calls.length)
        break journey
      }
      if (placement) {
        await page.goto(originalUrl)
        const added = await box(second.card_id)
        console.log({ previous, added, second })
        assert.deepEqual(await box(one.card_id), previous)
        assert.equal(added.x, previous.x)
        assert.ok(added.y >= previous.y + previous.height && added.y < previous.y + previous.height + 100)
        await page.reload()
        assert.deepEqual(await box(second.card_id), added)
        assert.deepEqual(await read(canvasPath), full)
        await verifyIdle()
        console.log('准备', tasks.items?.length ?? tasks.length, before.analysis_calls.length, before.media_calls.length)
        break journey
      }
      await click('返回画布列表')
      await page.getByRole('dialog', { name: '拍摄准备' }).waitFor({ state: 'hidden' })
      await reopen()
      const savePlan = async name => {
        const saving = page.waitForResponse(r => r.url().endsWith(single.id) && r.request().method() === 'PUT')
        await click(name)
        const res = await saving
        assert.ok(res.ok(), await res.text())
        const plan = (await res.json()).data
        assert.deepEqual(await read(singlePath), plan)
        return plan
      }
      if (progress) await counts(2, 1)
      await click('编辑摄影方向')
      await page.getByLabel('摄影场次').selectOption('later')
      const original = resolveDesign ? '固定机位' : '侧面跟拍'
      await page.getByLabel('本场摄影方向').fill(original)
      await savePlan('采用摄影方向')
      await click('手写一镜')
      await page.getByLabel('镜头剧本位置').selectOption('end')
      for (const [label, value] of Object.entries({ 创作意图: '补镜交代去向', 画面: '车门打开', 声音: '开门声', 拍法: '平视', 预计秒数: '4' }))
        await page.getByLabel(label, { exact: true }).fill(value)
      const designed = await savePlan('保存镜头')
      assert.deepEqual(await read(canvasPath), full)
      if (progress) await counts(3, 1)
      await select(2)
      if (dual) {
        const fileBefore = await read(file)
        const popup = page.waitForEvent('popup')
        await page.evaluate(() => { window.open('about:blank') })
        const canvas = await popup
        canvas.setDefaultTimeout(10000)
        await canvas.goto(originalUrl)
        await openCardList(canvas)
        assert.ok(await add.isEnabled())
        await canvas.getByRole('button', { name: '文本卡', exact: true }).click()
        const text = canvas.getByRole('textbox', { name: '文本内容', exact: true })
        // 只延迟或中断浏览器的原请求，所有正式回执均来自后端。
        const pending = Promise.withResolvers()
        const next = Promise.withResolvers()
        const waitForSave = gate => Promise.race([gate.promise, new Promise((_, reject) => {
          setTimeout(() => reject(new Error('画布未提交预期的自动保存')), 10000).unref()
        })])
        const savePath = target => target.pathname.endsWith('/generation-canvases/' + one.canvas_id)
        await canvas.route(savePath, route => {
          if (route.request().method() !== 'PUT') return route.continue()
          const cards = route.request().postDataJSON().document.cards
          if (cards.some(c => c.text === '第一版')) pending.resolve(route)
          else if (cards.some(c => c.text === '第二版')) next.resolve(route)
          else return route.continue()
        })
        await text.fill('第一版')
        const first = await waitForSave(pending)
        await click('编辑摄影方向')
        await page.getByLabel('摄影场次').selectOption('later')
        await page.getByLabel('本场摄影方向').fill('逆光跟拍')
        await text.fill('第二版')
        const revised = await savePlan('采用摄影方向')
        assert.equal(revised.revision, designed.revision + 1)
        await select(2)
        await click('查看设计差异')
        const warning = page.getByText(/本机画布有未保存的输入/)
        await warning.waitFor({ timeout: 4000 })
        assert.ok(await add.isDisabled())
        await page.getByRole('region', { name: '设计差异' }).waitFor()
        await first.continue()
        const secondSave = await waitForSave(next)
        const interim = await read(canvasPath)
        assert.equal(interim.document.cards.at(-1).text, '第一版')
        assert.equal(await text.inputValue(), '第二版')
        assert.ok(await warning.isVisible())
        await secondSave.abort()
        await canvas.reload()
        await canvas.getByRole('button', { name: '恢复本地内容' }).waitFor()
        assert.deepEqual(await read(canvasPath), interim)
        await canvas.unroute(savePath)
        await canvas.getByRole('button', { name: '恢复本地内容' }).click()
        await canvas.getByRole('button', { name: '确认提交原保存请求' }).click()
        await warning.waitFor({ state: 'hidden', timeout: 10000 })
        const saved = await read(canvasPath)
        assert.equal(saved.document.cards.at(-1).text, '第二版')
        await click('收起设计差异')
        await click('查看设计差异')
        await page.getByRole('region', { name: '设计差异' }).waitFor()
        assert.ok(await add.isEnabled())
        const receipt = await submit()
        const applied = await read(canvasPath)
        assert.equal(applied.revision, saved.revision + 1)
        assert.deepEqual(applied.document.cards.find(c => c.id === saved.document.cards.at(-1).id), saved.document.cards.at(-1))
        assert.match(applied.document.cards.find(c => c.id === receipt.card_id).design_requirements.cinematography, /逆光跟拍/)
        assert.deepEqual(await read(singlePath), { ...revised, additions: [second, receipt] })
        assert.deepEqual(await read(file), fileBefore)
        assert.equal((await read(trialUrl)).revision, initial.revision + 1)
        await verifyIdle()
        console.log('双窗口', id, single.id, interim.revision, saved.revision, receipt, file_id, before.analysis_calls.length, before.media_calls.length)
        break journey
      }
      const third = await submit()
      const final = await read(canvasPath)
      assert.equal(final.document.cards.length, keepCamera ? 10 : 9)
      assert.deepEqual(final.document.cards.slice(0, full.document.cards.length), full.document.cards)
      assert.deepEqual((await read(singlePath)), { ...designed, additions: [second, third] })
      for (const item of [one, second, third]) {
        const basis = final.document.fixed_source.shot_basis[item.card_id]
        assert.equal(basis.shot.id, item.shot_id)
        assert.equal(basis.scene.id, item.scene_id)
      }
      for (const item of [one, second]) assert.deepEqual(final.document.fixed_source.shot_basis[item.card_id],
        full.document.fixed_source.shot_basis[item.card_id])
      assert.match(final.document.cards.find(card => card.id === third.card_id).design_requirements.cinematography, new RegExp(original))
      assert.equal(third.revision, designed.revision)
      assert.ok(third.revision > second.revision)
      assert.equal((await read(path)).canvas_count, 3)
      console.log('补镜', second, third)
      if (progress) {
        await counts(3, 2)
        await click('取消拟交付')
        await select(5)
        const fourth = await submit()
        assert.deepEqual(fourth.added.map(row => row.shot_id), [single.shots[2].id])
        assert.deepEqual((await read(singlePath)).additions, [second, third, fourth])
        const completed = await read(canvasPath)
        assert.equal(completed.revision, fourth.canvas_revision)
        assert.deepEqual(completed.document.cards.filter(c => c.type === 'direction.shot').map(c => c.id).sort(),
          [one, second, third, fourth].map(r => r.card_id).sort())
        await click('返回画布列表')
        await checkListing(3, 3)
        await click(empty.name)
        await page.getByRole('dialog', { name: '拍摄准备' }).waitFor()
        await click('返回画布列表')
        await page.goto(url + '&canvases=' + id)
        await checkListing(3, 3)
        assert.deepEqual((await read(trialUrl)).revision, initial.revision + 1)
        assert.deepEqual((await read(file)).canvas_locations, usages.canvas_locations)
        await verifyIdle()
        console.log('整场补齐', id, fourth, before.analysis_calls.length, before.media_calls.length)
        break journey
      }
      if (compare) {
        const review = async (snapshot, phrases) => {
          await click('查看设计差异')
          const panel = page.getByRole('region', { name: '设计差异' })
          if (snapshot.revision === final.revision) await panel.locator('summary').filter({ hasText: '摄影与拍法' }).last().click({ timeout: 5000 })
          for (const phrase of phrases) await panel.getByText(phrase).first().waitFor({ timeout: 5000 })
          assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth))
          console.log('核对', snapshot.revision, await panel.innerText())
          await click('收起设计差异')
          assert.deepEqual(await read(canvasPath), snapshot)
        }
        await page.context().setOffline(true)
        try {
          await click('查看设计差异')
          await page.getByText('读取失败，请重新查看设计差异').waitFor({ timeout: 5000 })
        } finally { await page.context().setOffline(false) }
        await review(final, ['没有差异', original])
        const adjust = async (snapshot, value, exception) => {
          const document = structuredClone(final.document)
          const card = document.cards.find(item => item.id === third.card_id)
          card.design_requirements.cinematography = value
          card.visible_result.text = '车门关上'
          Object.assign(card.sound, { authorship: 'unknown', purpose: 'constraint', source_locator: '现场录音' })
          if (keepCamera) {
            const [link] = document.cards.find(c => c.id === one.card_id).productions
            const image = document.cards.find(c => c.id === link.model_card_id)
            assert.equal(image.prompt.segments[0].text, '原定院门')
            image.prompt.segments[0].text = '手改院门'
            document.cards.push({ id: 'extra', type: 'model.image', prompt: { segments: [{ id: 'p', kind: 'text', text: '额外尝试' }] } },
              { id: 'manual', type: 'direction.shot', name: '手工补拍', visible_result: { text: '回望' } })
          }
          if (exception) card.design_exceptions = { cinematography: exception }
          await send(canvasPath, { request_id: crypto.randomUUID(), expected_revision: snapshot.revision, document }, 'PUT')
          return read(canvasPath)
        }
        const handheld = await adjust(final, '手持')
        await review(handheld, ['仅画布改', '现场录音', '约束', '手持'])
        if (resolveDesign) {
          const panel = page.getByRole('region', { name: '设计差异' })
          const camera = panel.locator('details').filter({ hasText: '摄影与拍法' }).last()
          const changeDirection = async value => {
            await click('编辑摄影方向')
            await page.getByLabel('摄影场次').selectOption('later')
            await page.getByLabel('本场摄影方向').fill(value)
            return savePlan('采用摄影方向')
          }
          const commit = async (choice, expected, custom) => {
            await camera.getByLabel('冲突取舍').selectOption(choice, { timeout: 5000 })
            if (custom) await camera.getByLabel('自定义内容').fill(custom)
            await camera.getByText('最终预览 · ' + expected).waitFor({ timeout: 5000 })
            const saving = page.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
            await click('更新画布')
            const res = await saving
            assert.ok(res.ok(), await res.text())
            const receipt = (await res.json()).data
            console.log('取舍', choice, receipt)
            const item = { [third.card_id]: ['camera'] }
            assert.deepEqual(receipt.applied, choice === 'keep' ? {} : item)
            assert.deepEqual(receipt.kept, choice === 'adopt' ? undefined : item)
            if (choice === 'keep') {
              const command = res.request().postDataJSON()
              for (const [choices, status] of [
                [{}, 409],
                [{ [third.card_id]: { camera: { action: 'custom', text: ' ' } } }, 422],
                [{ [third.card_id]: { intent: { action: 'adopt' } } }, 422],
              ]) {
                const rejected = await page.request.post(res.url(), { data: { ...command, choices }, headers: headers() })
                assert.equal(rejected.status(), status)
              }
            }
            const after = await read(canvasPath)
            assert.equal(after.revision, receipt.canvas_revision)
            assert.equal(after.document.cards.find(c => c.id === third.card_id).design_requirements.cinematography, expected)
            await panel.getByRole('status').last().waitFor({ timeout: 5000 })
            if (keepCamera) {
              const feedback = await panel.getByRole('status').last().innerText()
              assert.match(feedback, /摄影与拍法 · 已保留画布/)
              assert.doesNotMatch(feedback, /已更新/)
            }
            await click('收起设计差异')
            return after
          }
          const usageBeforeKeep = keepCamera && await read(file)
          const revised = await changeDirection('跟拍')
          await click('查看设计差异')
          await camera.getByLabel('冲突取舍').selectOption('adopt', { timeout: 5000 })
          await camera.getByText('最终预览 · 跟拍 平视').waitFor()
          await camera.getByLabel('冲突取舍').selectOption('')
          assert.equal(await panel.getByText('更新画布').count(), 0)
          assert.deepEqual(await read(canvasPath), handheld)
          assert.deepEqual(await read(singlePath), revised)
          assert.deepEqual(await commit('keep', '手持'), handheld)
          await click('查看设计差异')
          await camera.getByText('摄影与拍法 · 已保留画布').waitFor({ timeout: 5000 })
          assert.equal(await camera.getAttribute('open'), null)
          await camera.locator('summary').click()
          await camera.getByText('上次实际应用 · 固定机位 平视').waitFor()
          assert.equal((await read(singlePath)).applied_designs, undefined)
          if (keepCamera) {
            const [link] = handheld.document.cards.find(c => c.id === one.card_id).productions
            const row = panel.getByRole('article').filter({ hasText: link.model_card_id })
            await row.getByRole('button', { name: '保留当前全文' }).click({ timeout: 5000 })
            const pending = page.waitForResponse(r => r.url().includes('/replace-prompts?') && r.request().method() === 'POST')
            await click('确认选中正文')
            const response = await pending
            assert.ok(response.ok(), await response.text())
            const prompt = (await response.json()).data
            assert.deepEqual(prompt.applied, [])
            assert.deepEqual(prompt.kept, [link.model_card_id])
            await row.getByText('已保留画布', { exact: true }).waitFor({ timeout: 5000 })
            await click('收起设计差异')
            const { keepCameraAndFill } = await import('./keepCamera.mjs')
            const retained = await read(singlePath)
            assert.deepEqual(await read(file), usageBeforeKeep)
            await verifyIdle()
            await keepCameraAndFill({ page, list: url + '&canvases=' + id, one, third, kept: handheld, read, canvasPath,
              replay: () => send(singlePath + '/add-shots' + query, replay), verifyIdle })
            assert.deepEqual((await read(studio + '/generation-canvases/' + one.canvas_id + '/runtime' + query)).runs, [])
            assert.deepEqual(await read(singlePath), retained)
            assert.deepEqual(await read(file), usageBeforeKeep)
            console.log('保留摄影', tasks.items.length, before.analysis_calls.length, before.media_calls.length, prompt, usageBeforeKeep.canvas_locations)
            break journey
          }
          await click('收起设计差异')
          const exception = await adjust(handheld, '手持', '局部手持')
          await review(exception, ['双方不同', '局部手持'])
          await adjust(exception, '手持')
          await changeDirection('摇摄')
          await click('查看设计差异')
          // 另一窗口保存使版本变化。冲突后的首次重读断网，再次核对仍应保留未变项的输入。
          await camera.getByLabel('冲突取舍').selectOption('custom')
          await camera.getByLabel('自定义内容').fill('缓慢摇摄')
          await adjust(await read(canvasPath), '手持')
          const failedRead = url => url.pathname === new URL(canvasPath).pathname
          await page.route(failedRead, route => route.abort(), { times: 1 })
          const conflict = page.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
          await click('更新画布')
          assert.equal((await conflict).status(), 409)
          await page.getByText('读取失败，请重新查看设计差异').waitFor({ timeout: 5000 })
          await click('查看设计差异')
          await camera.getByLabel('自定义内容').waitFor({ timeout: 5000 })
          assert.equal(await camera.getByLabel('自定义内容').inputValue(), '缓慢摇摄')
          await commit('custom', '缓慢摇摄', '缓慢摇摄')
          assert.equal((await read(singlePath)).applied_designs, undefined)
          await click('查看设计差异')
          await camera.locator('summary').click()
          const adopted = await commit('adopt', '摇摄\n平视')
          assert.deepEqual(adopted.document.fixed_source, final.document.fixed_source)
          const latest = await read(singlePath)
          assert.deepEqual(latest.applied_designs, { [third.card_id]: { camera: '摇摄\n平视' } })
          assert.deepEqual(latest.first_delivery, revised.first_delivery)
        } else {
          await click('编辑摄影方向')
          await page.getByLabel('摄影场次').selectOption('later')
          await page.getByLabel('本场摄影方向').fill('固定机位')
          const revised = await savePlan('采用摄影方向')
          await review(handheld, ['双方不同', '固定机位', '车门关上'])
          const same = await adjust(handheld, '固定机位\n平视')
          await review(same, ['双方相同'])
          const exception = await adjust(same, '固定机位\n平视', '固定机位\n平视')
          const viewport = page.viewportSize()
          await page.setViewportSize({ width: 390, height: 844 })
          await review(exception, ['双方不同', '局部例外'])
          await page.setViewportSize(viewport)
          const restored = await adjust(exception, '侧面跟拍\n平视')
          await review(restored, ['仅方案改', '仅画布改'])
          if (updateDesign) {
            const apply = async (before, plan, camera) => {
              await click('查看设计差异')
              const panel = page.getByRole('region', { name: '设计差异' })
              await panel.getByRole('checkbox', { name: /摄影与拍法/ }).check({ timeout: 5000 })
              const saving = page.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
              await click('更新画布')
              const res = await saving
              assert.ok(res.ok(), await res.text())
              const receipt = (await res.json()).data
              console.log('设计更新', receipt)
              const expected = structuredClone(before.document)
              expected.cards.find(card => card.id === third.card_id).design_requirements.cinematography = camera
              const after = await read(canvasPath)
              assert.equal(after.revision, before.revision + 1)
              assert.equal(receipt.canvas_revision, after.revision)
              assert.deepEqual(receipt.applied, { [third.card_id]: ['camera'] })
              assert.deepEqual(after.document, expected)
              const command = res.request().postDataJSON()
              assert.ok(command.request_id)
              assert.deepEqual(await send(res.url(), command), receipt)
              const obsolete = await page.request.post(res.url(), { data: { ...command, request_id: crypto.randomUUID() }, headers: headers() })
              assert.equal(obsolete.status(), 409)
              const repeated = await send(res.url(), { ...command, request_id: crypto.randomUUID(), canvas_revision: after.revision })
              assert.deepEqual(repeated, { ...receipt, applied: {} })
              assert.deepEqual(await read(canvasPath), after)
              const latest = await read(singlePath)
              assert.deepEqual(latest, { ...plan, applied_designs: { [third.card_id]: { camera } } })
              await panel.getByText('摄影与拍法 · 未改', { exact: true }).last().waitFor()
              assert.equal(await panel.getByRole('checkbox').count(), 0)
              await click('收起设计差异')
              await review(after, ['仅画布改', '车门关上'])
              return after
            }
            const firstUpdate = await apply(restored, revised, '固定机位\n平视')
            await click('编辑摄影方向')
            await page.getByLabel('摄影场次').selectOption('later')
            await page.getByLabel('本场摄影方向').fill('摇摄')
            const secondUpdate = await apply(firstUpdate, await savePlan('采用摄影方向'), '摇摄\n平视')
            await page.locator('#plan-shot-' + third.shot_id).getByRole('button', { name: '编辑镜头', exact: true }).click({ timeout: 5000 })
            await page.getByLabel('创作意图', { exact: true }).fill('交代车内去向')
            await page.getByLabel('预计秒数', { exact: true }).fill('6')
            const edited = await savePlan('保存镜头')
            await click('查看设计差异')
            const panel = page.getByRole('region', { name: '设计差异' })
            await panel.getByRole('checkbox', { name: /创作意图/ }).check({ timeout: 5000 })
            await click('收起设计差异')
            assert.deepEqual(await read(canvasPath), secondUpdate)
            await click('查看设计差异')
            await panel.getByRole('checkbox', { name: /预计时长/ }).check({ timeout: 5000 })
            assert.equal(await panel.getByRole('checkbox', { name: /创作意图/ }).isChecked(), false)
            const saved = page.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
            await click('更新画布')
            const result = await saved
            assert.ok(result.ok(), await result.text())
            const receipt = (await result.json()).data
            console.log('仅更新预计时长', receipt)
            assert.deepEqual(receipt.applied, { [third.card_id]: ['duration'] })
            const expected = structuredClone(secondUpdate.document)
            expected.cards.find(card => card.id === third.card_id).estimated_duration.text = '6 秒'
            const changed = await read(canvasPath)
            assert.equal(changed.revision, secondUpdate.revision + 1)
            assert.deepEqual(changed.document, expected)
            assert.deepEqual(await read(singlePath), { ...edited, applied_designs: {
              [third.card_id]: { camera: '摇摄\n平视', duration: '6 秒' },
            } })
            await panel.getByText(/已更新.*预计时长/).waitFor({ timeout: 5000 })
            await click('收起设计差异')
            await review(changed, ['创作意图 · 仅方案改', '画面 · 仅画布改', '车门关上'])
          } else {
            const missing = structuredClone(restored.document)
            missing.cards = missing.cards.filter(card => card.id !== second.card_id)
            await send(canvasPath, { request_id: crypto.randomUUID(), expected_revision: restored.revision, document: missing }, 'PUT')
            await review(await read(canvasPath), ['无法核实部分镜头', '仅方案改'])
            assert.deepEqual(await read(singlePath), revised)
          }
        }
        await verifyIdle()
      }
      let sample = final
      let material
      if (separate) {
        await verifyIdle()
        const note = { id: 'note', type: 'model.text', model_id: process.env.CANVAS_BROWSER_DATABASE_URL ? 'canvas-project-text' : 'canvas-runtime-text',
          prompt: { segments: [{ id: 'prompt', kind: 'text', text: '车门试拍记录' }] } }
        const picture = await page.evaluate(() => {
          const canvas = document.createElement('canvas')
          canvas.width = 12
          return canvas.toDataURL().split(',')[1]
        })
        const upload = await page.request.post(studio + '/files/upload', { multipart: {
          project_id: 'canvas-project', file: { name: 'door.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') },
        } })
        assert.ok(upload.ok(), await upload.text())
        const file_id = (await upload.json()).data.id
        await send(canvasPath, { request_id: crypto.randomUUID(), expected_revision: final.revision,
          document: { ...final.document, cards: [...final.document.cards, note, { type: 'content.image', id: 'door-image', file_id }] } }, 'PUT')
        sample = await read(canvasPath)
        material = await read(studio + '/files/' + file_id)
        assert.ok(material.canvas_locations.some(row => row.canvas_id === one.canvas_id && row.card_id === 'door-image'))
        const baseUrl = studio + '/generation-canvases/' + one.canvas_id
        const precheck = await send(baseUrl + '/precheck' + query, { card_id: note.id })
        assert.ok(precheck.preview_token, JSON.stringify(precheck.diagnostics))
        await send(controls, { release: 2 })
        const run = await send(baseUrl + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: precheck.preview_token })
        let record
        for (let i = 0; i < 120; i++) {
          record = (await read(baseUrl + '/runtime' + query)).runs.find(r => r.id === run.run_id)
          if (record?.lifecycle === 'finished') break
          await page.waitForTimeout(250)
        }
        assert.ok(record?.nodes[0].result_set_id, JSON.stringify(record))
        const prepared = await read(controls)
        assert.equal(prepared.calls.length, before.calls.length + 1)
        assert.equal(prepared.calls.at(-1).text, note.prompt.segments[0].text)
        assert.deepEqual(prepared.media_calls, before.media_calls)
        before = prepared
        tasks = await read(api + '/api/v1/film/tasks')
        console.log('素材和试拍记录', file_id, run)
      }
      await delivery.getByText(/打开对应镜头/).click()
      await page.waitForURL('**/canvases/' + one.canvas_id + '?card=' + third.card_id, { timeout: 5000 })
      if (separate) {
        const { openCanvasCard, closeCanvasDetails } = await import('./generationCanvasWorkbench.browser-helpers.mjs')
        const chapterBefore = await read(path)
        const runtimePath = studio + '/generation-canvases/' + one.canvas_id + '/runtime' + query
        const history = await read(runtimePath)
        const project = await read(studio + '/projects/canvas-project')
        await openCanvasCard(page, third.card_id)
        await closeCanvasDetails(page)
        for (const name of ['经典深色', '雾蓝纯色', '雾蓝微渐变']) {
          await page.getByRole('button', { name: '画布配色', exact: true }).press('Enter')
          await page.getByRole('menuitemradio', { name, exact: true }).click({ timeout: 5000 })
          await openCanvasCard(page, third.card_id)
          await click('当前画布设计')
          await page.getByLabel('设计要求', { exact: true }).click({ trial: true })
          await page.screenshot({ animations: 'disabled', path: output + '/design-' + name + '.png' })
          await click('完成')
          await closeCanvasDetails(page)
        }
        const detail = await openCanvasCard(page, third.card_id)
        await detail.getByRole('button', { name: '当前画布设计' }).click({ timeout: 5000 })
        const input = page.getByLabel('设计要求', { exact: true })
        const originalCamera = '侧面跟拍\n平视'
        assert.equal(await input.inputValue(), originalCamera)
        const change = async value => {
          await input.fill(value)
          await click('预览影响')
          await click('采用设计')
        }
        await change('手持低机位')
        await click('画布共同要求')
        await change('保留晨雾')
        const name = final.document.cards.find(c => c.id === third.card_id).name
        await click(name + ' · 局部例外')
        await change('只拍车门')
        const save = async () => {
          await click('完成')
          await closeCanvasDetails(page)
          await click('保存画布')
          await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
          return read(canvasPath)
        }
        const changed = await save()
        const expected = structuredClone(sample.document)
        expected.design_requirements = { cinematography: '保留晨雾' }
        const edited = expected.cards.find(c => c.id === third.card_id)
        edited.design_requirements.cinematography = '手持低机位'
        edited.design_exceptions = { cinematography: '只拍车门' }
        assert.deepEqual(changed.document, expected)
        await openCanvasCard(page, third.card_id)
        await click('当前画布设计')
        await click('取回交付拍法')
        assert.equal(await input.inputValue(), originalCamera)
        assert.equal(await page.getByLabel('影响镜头').innerText(), '无')
        assert.match(await page.getByRole('dialog', { name: '当前画布设计' }).innerText(), /局部例外优先生效.*只拍车门/)
        await page.screenshot({ animations: 'disabled', path: output + '/restore.png' })
        await click('取消预览')
        assert.equal(await input.inputValue(), '手持低机位')
        assert.deepEqual(await read(canvasPath), changed)
        await click('取回交付拍法')
        await click('采用设计')
        const restored = await save()
        edited.design_requirements.cinematography = originalCamera
        assert.deepEqual(restored.document, expected)
        assert.equal(restored.revision, changed.revision + 1)
        assert.deepEqual(await read(studio + '/files/' + material.id), material)
        assert.deepEqual((await read(runtimePath)).runs, history.runs)
        assert.deepEqual(await read(path), chapterBefore)
        assert.deepEqual(await read(studio + '/projects/canvas-project'), project)
        assert.deepEqual(await read(singlePath), { ...designed, additions: [second, third] })
        await openCanvasCard(page, third.card_id)
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await click('继续完善拍摄方案')
        await page.getByText(/正在编辑拍摄方案/).waitFor({ timeout: 8000 })
        await click('当前画布设计')
        await page.waitForURL('**/canvases/' + one.canvas_id)
        const modal = page.getByRole('dialog', { name: '当前画布设计' })
        await modal.waitFor({ timeout: 8000 })
        assert.equal(await input.inputValue(), '保留晨雾')
        await input.click({ trial: true })
        await page.screenshot({ animations: 'disabled', path: output + '/switch.png' })
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth))
        await click('完成')
        await page.setViewportSize(viewport)
        assert.deepEqual(await read(canvasPath), restored)
        console.log('取回前后', changed.revision, restored.revision)
      }
    }
    scenes[4].items[0].text = '新稿开门'
    const updated = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
    assert.notEqual(updated.basis_version, batch.basis_version)
    const reopening = editor()
    await page.goto(url + '&canvases=' + id)
    const existing = page.getByRole('region', { name: '已有画布' })
    const paired = existing.getByRole('listitem').filter({ has: page.getByRole('link', { name: base.name, exact: true }) })
    const open = paired.getByRole('button', { name: '拍摄设计', exact: true })
    await open.waitFor()
    assert.equal(await existing.getByRole('listitem').count(), 3)
    assert.equal(await existing.getByRole('button', { name: '拍摄设计' }).count(), 2)
    const chapterAfter = await read(path)
    assert.equal(chapterAfter.canvas_count, 3)
    assert.equal(chapterAfter.undelivered_count, 1)
    assert.equal(await page.getByRole('button', { name: base.name, exact: true }).count(), 0)
    await open.click()
    await page.getByLabel('拟交付第 5 场', { exact: true }).check()
    assert.match(await delivery.innerText(), /留存5/)
    const sync = await page.request.post(target + '/sync', { data: {
      edit_token: (await reopening).postDataJSON().edit_token, revision: batch.revision, confirm: true,
      basis_version: batch.basis_version, chapter_version: updated.basis_version,
    } })
    assert.equal(sync.status(), 409)
    assert.match(await sync.text(), /已固定剧本/)
    assert.deepEqual(await read(target), { ...batch, first_delivery: receipt })
    const old = await read(target)
    assert.equal(old.structured_script.scenes.length, 20)
    assert.equal(old.structured_script.scenes[4].items[0].text, '敲门 5')
    assert.deepEqual(old.structured_script.identity_basis, batch.structured_script.identity_basis)
    assert.deepEqual((await read(studio + '/generation-canvases/' + receipt.canvas_id + query)).document, canvas.document)
    console.log('部分首交', receipt)
  } else {
    assert.match(await delivery.innerText(), /可纳入.*留存1.*仅设计.*等待前场分镜.*下车姿态.*留存3/s)
    assert.doesNotMatch(await delivery.innerText(), /留存5|留存8/)
    assert.equal(await page.getByLabel('本次工作第 2 场', { exact: true }).isChecked(), false)
    for (const n of [5, 8]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
    assert.match(await delivery.innerText(), /超出时限.*等待前场分镜.*暂不纳入.*留存5.*可纳入.*留存8.*已规划.*缺正文/s)
    await delivery.getByLabel('纳入第 1 镜').uncheck({ timeout: 3000 })
    assert.match(await delivery.innerText(), /拟新增 1 镜/)
    const eighth = delivery.getByRole('article').filter({ hasText: '留存8' })
    await eighth.getByLabel('纳入图片位置 1').uncheck({ timeout: 3000 })
    assert.match(await delivery.innerText(), /拟新增 1 镜.*制作位置 1/)
    assert.ok(await eighth.getByLabel('纳入图片位置 2').isChecked())
    await eighth.getByLabel('纳入图片位置 2').uncheck()
    assert.match(await delivery.innerText(), /拟新增 1 镜.*制作位置 0/)
    await eighth.getByLabel('纳入主拍法').check()
    assert.match(await delivery.innerText(), /拟新增 1 镜.*制作位置 2/)
    assert.match(await eighth.innerText(), /缺正文.*待素材/)
    await page.getByLabel('拟交付第 8 场', { exact: true }).uncheck()
    await page.getByLabel('拟交付第 1 场', { exact: true }).uncheck()
    assert.match(await delivery.innerText(), /没有可独立交付的镜头/)
    assert.ok(await delivery.getByLabel('纳入第 3 镜').isDisabled())
    await click('取消拟交付')
    assert.equal(await delivery.count(), 0)
    await click('返回画布列表')
    await click(empty.name)
    await page.getByLabel('拟交付第 4 场', { exact: true }).check()
    assert.match(await delivery.innerText({ timeout: 3000 }), /没有可独立交付的镜头/)
    await delivery.getByRole('button', { name: '定位剧本条目' }).first().click()
    const excerpt = page.getByRole('region', { name: '剧本位置', exact: true })
    assert.equal(await excerpt.locator('mark').innerText(), '敲门 4')
    await click('返回定位处')
    await click('取消拟交付')
    assert.deepEqual(await read(emptyPath), empty)
    assert.deepEqual(await read(target), batch)
  }
  assert.deepEqual(await read(trialUrl), original)
  if (!partial && !restore) assert.deepEqual(await read(studio + '/generation-canvases'), canvases)
  assert.deepEqual(await read(file), usages)
  await verifyIdle()
  console.log('分批准备', batch.id, batch.revision, file_id, before.analysis_calls.length, before.media_calls.length)
} finally {
  if (assistant) assistant.close()
  await cleanup()
  if (fixture) await fixture.cleanup()
}
