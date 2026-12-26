import { restoreDivision } from './restoreDivision.mjs'
import { reuseJourney } from './storyboardReuseJourney.mjs'
import { videoReceipts } from './storyboardAppearanceVideo.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const fixture = await browserOutput('jellyfish-sample-fresh-') + '/sample.mp4'
const { output, api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-sample-fresh-', port: 5546, apiPort: 9546,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_MEASURE_TEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture,
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const render = (path, color) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=' + color + ':s=160x90:d=0.5', '-frames:v', '1', path])
  render(fixture, 'red')
  render(output + '/media/costume.png', 'blue')
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const query = '?project_id=canvas-project'
  const { text: raw, spans } = JSON.parse(readFileSync(process.env.CANVAS_TEST_SAMPLE, 'utf8'))
  assert.equal(createHash('sha256').update(raw).digest('hex'), '80ee6f8e733a957391d74f6297b483598e3c033232d9ee27a962a5cff24a0cfa')
  const parts = spans.map(({ start, end }) => [...raw].slice(start, end).join(''))
  const note = parts.pop()
  const explanation = note.match(/便携终端[^。]+。[^。]+。/)[0]
  const header = raw.slice(0, spans[0].start).trim()
  const actor = (name, excerpt = name) => ({ name, excerpt, kind: 'character', description: name })
  const prop = (name, excerpt = name) => ({ ...actor(name, excerpt), kind: 'prop' })
  const roster = [
    [actor('林渡', '林渡站在检测台前'), actor('工程师', '工程师抬头看向林渡'), actor('怪手', '一只灰黑的手'),
      prop('旧椅子', '旧椅子在台'), prop('调试大屏', '工程师向前走到调试大屏前'), prop('便携终端', '便携终端还亮着'),
      { ...actor('阿旧', '阿旧（终端扬声器）'), voice_device: '便携终端', description: '断开调试连接后仍在本地运行' }],
    [actor('林渡', '林渡向前抢了一步'), actor('工程师', '从背后抓住工程师'), actor('屏幕里的手', '屏幕里的手突然松开')],
    [actor('林渡', '林渡把一条腿收回来'), actor('工程师', '工程师刚撑起半个身子'), actor('异怪', '异怪整个挤出屏幕'),
      prop('椅子', '抄起椅子'), prop('屏幕', '闪烁的屏幕')],
    [actor('林渡', '林渡还没站稳'), actor('工程师', '工程师缩起肩膀'), actor('异怪', '异怪绕到工程师'), prop('椅子', '椅子砸下来')],
    [actor('林渡', '林渡还在过道上'), actor('工程师', '工程师缩在罩里'), actor('异怪', '异怪在光里当场消散'),
      prop('屏幕', '工位屏幕已经黑了'), actor('处置队', '官方处置队首次正面入镜'),
      { ...actor('持炮队员', '一名队员手持机载激光炮'), member_of: '处置队', description: '持机载激光炮' }],
  ]
  assert.equal(parts.length, 5)
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '测试1', index: 0, raw_text: raw })
  console.log(output)
  // 测试提供方只返回受控的提及与证据，身份、分组、形象均从公开结果验证。
  const identity = name => ({ 怪手: '异怪', 屏幕里的手: '异怪', 椅子: '旧椅子', 屏幕: '调试大屏' })[name] ?? name
  const classifications = [{ excerpt: header, category: '文档信息' }]
  const expected = []
  for (const part of parts) {
    const [scene, ...shots] = part.trim().split(/(?=镜 1-0[1-5]-0[1-4])/)
    classifications.push({ excerpt: scene.trim(), category: '剧本结构', marker: '场号' })
    for (const shot of shots) {
      expected.push(shot.trim())
      const excerpt = shot.split('｜')[0]
      classifications.push({ excerpt, category: '剧本结构', marker: '镜号' })
      const body = shot.slice(excerpt.length).trim()
      const mentions = roster.flat().filter(row => body.includes(row.excerpt))
        .sort((a, b) => body.indexOf(a.excerpt) - body.indexOf(b.excerpt))
        .map(({ name, excerpt }) => {
          name = identity(name)
          const root = roster.flat().find(row => row.name === name).excerpt
          return { name, excerpt, kind: '描述', ...(excerpt !== root && { target: root,
            clues: [{ kind: '直接', condition: '同一工位行动连续', quote: excerpt }] }) }
        })
      const references = body.includes('他的脸') ? [{ excerpt: '他的脸', role: '动作主体',
        targets: [classifications.flatMap(c => c.mentions ?? []).findIndex(m => m.name === '工程师') + 1],
        certainty: '已确定', evidence: ['工程师在同一画面的前景抬头。'], reason: '椅子下落前受威胁者' }] : []
      classifications.push({ excerpt: body, category: '剧情正文', mentions, references })
    }
  }
  classifications.push({ excerpt: note.trim(), category: '连续性说明' })
  await send(controls, { sample_analysis: { classifications } })
  const started = Date.now()
  const stages = []
  const mark = async stage => {
    const receipt = await send(controls)
    assert.equal(receipt.media_calls.length, 0, stage)
    stages.push({ stage, elapsedMs: Date.now() - started, requests: receipt.model_invocations })
    console.log(stages.at(-1))
  }
  const dashboard = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(dashboard)
  await page.getByRole('button', { name: /测试1 · 编辑章节/ }).click()
  await button('分析原文').click()
  await page.getByText('理解尚未保存').waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = await send(chapters + '/planning')
  assert.equal(saved.source_classifications.filter(c => c.marker === '镜号').length, 15)
  await mark('章节分析')
  const division = { parts, notes: [['production', header], ['continuity', note]] }
  await page.goto(dashboard)
  await restoreDivision(page, studio, 'planning', division)
  await page.getByText('5 场 · 全部覆盖').waitFor()
  await button('确认划分').click()
  await button('批量提取对象').waitFor()
  const id = new URL(page.url()).searchParams.get('draft')
  const configure = new URL(page.url())
  configure.searchParams.set('step', 'configure')
  page.setDefaultTimeout(30000)
  assert.ok(id)
  const path = chapters + '/planning/storyboard-drafts/' + id
  const read = () => send(path + query)
  const cross = path + '/cross-scene-objects' + query
  const until = async predicate => {
    for (let i = 0; i < 90; i++) {
      if (await predicate()) return
      await delay(150)
    }
    assert.fail('未等到预期状态')
  }
  const opening = expected[0]
  const cut = opening.indexOf('△对白空一拍')
  assert.ok(cut > 0)
  const boundary = { position: '检测台前', facing: '工程师', held_objects: '无', motion: '说完停顿', sound: '通风声' }
  await send(controls, {
    group_production: [{ id: 's0', segments: [
      { id: 'report', excerpt: opening.slice(0, cut), seconds: 7, ratio: '16:9', mode: 'subject_reference', end_state: boundary },
      { id: 'disconnect', excerpt: opening.slice(cut), seconds: 6, ratio: '16:9', mode: 'subject_reference',
        start_state: boundary, cut_reason: '对白之间停顿' },
    ] }],
    organization_sources: Object.fromEntries(parts.map((text, i) => [text.trim(), roster[i]])),
    storyboard_release: 100,
  })
  await mark('结构确认')
  const draft = await read()
  assert.equal(draft.scenes.length, 5)
  assert.ok(draft.source_notes.some(({ span }) => raw.slice(span.start, span.end) === note.trim()))
  const { mentions, references } = draft.adopted_understanding
  assert.equal(mentions.length, 25)
  for (const name of ['林渡', '工程师', '异怪']) {
    const chain = mentions.filter(m => m.name === name)
    assert.equal(new Set(chain.map(m => m.identity_id)).size, 1)
    for (const m of chain.filter(m => m.target)) assert.equal(raw.slice(m.clues[0].start, m.clues[0].end), m.evidence)
  }
  assert.deepEqual(references[0].targets, [mentions.find(m => m.name === '工程师').identity_id])
  const linked = await send(path + query, {
    revision: draft.revision, stage: 'configure', source_version: draft.source_version, source_notes: draft.source_notes,
    scenes: draft.scenes.map((scene, i) => ({ ...scene, shooting_strategy: 'original',
      predecessor_id: draft.scenes[i - 1]?.id })),
  }, 'PUT')
  const adaptation = '本方案改编：以终端指示灯体现本地运行。'
  await send(path + '/context' + query, {
    revision: linked.revision, scene_id: draft.scenes[0].id, model_id: 'story-video-model', note: explanation + adaptation,
  }, 'PUT')
  await page.reload()
  await button('批量提取对象').click()
  await button('提取所选（5 场）').click()
  await until(async () => (await send(controls)).organization_calls?.length > 0)
  const normalize = rows => rows.map(text => text.trim()).sort()
  assert.deepEqual(normalize((await send(controls)).note_objects.map(row => row.script_text)), normalize(parts))
  await until(async () => (await send(cross)).report)
  const initial = await read()
  const { items, report } = await send(cross)
  assert.equal(report.entries.filter(x => x.reason === 'invalid').length, 0)
  assert.equal(items.length, roster.flat().length)
  assert.ok(items.every(row => row.appearance_id === 'default'))
  assert.equal(new Set(mentions.map(m => m.identity_id)).size, 9)
  assert.equal(stages[0].requests, 1)
  assert.equal(stages[1].requests, 1)
  const groups = [['林渡'], ['工程师'], ['异怪', '怪手', '屏幕里的手'], ['旧椅子', '椅子'], ['调试大屏', '屏幕']]
  const stories = groups.map(names => {
    const rows = items.filter(row => names.includes(row.candidate.name))
    assert.equal(rows.length, roster.flat().filter(row => names.includes(row.name)).length)
    const ids = new Set(rows.map(row => row.story_id || row.candidate.id))
    assert.equal(ids.size, 1, names[0])
    return [...ids][0]
  })
  assert.equal(new Set(stories).size, stories.length)
  assert.match(items.find(row => row.candidate.name === '阿旧').candidate.description, /语音角色.*便携终端/)
  assert.match(items.find(row => row.candidate.name === '持炮队员').candidate.description, /处置队/)
  const automaticGroups = new Set(items.map(row => row.story_id || row.candidate.id)).size
  assert.equal(automaticGroups, 9)
  await mark('准备对象')
  const front = ['object-browser-character', 'object-browser-image']
  const side = ['costume-character', 'costume-image']
  await send(cross, { revision: initial.revision, expected_impact: initial.object_impact,
    decisions: Object.fromEntries(items.map(({ candidate, task_id, story_id, scene_id }) => {
      const [asset_id, image_file_id] = scene_id === initial.scenes[1].id ? side : front
      return [candidate.id, {
        task_id, story_id: story_id || candidate.id,
        ...candidate.name === '林渡' && { asset_id, image_file_id, reference_changed: true },
      }]
    })) })
  await page.goto(configure.href)
  await button('查看场次 · ' + draft.scenes[0].title).click()
  await button('生成本场分镜').click()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: draft.scenes[0].title }).getByText('已完成').waitFor()
  await mark('首场设计')
  await button('拍摄准备').click()
  await button('加入生成队列（4 场）').click()
  await button('查看生成明细').click()

  await button('创建画布').waitFor({ timeout: 45000 })
  const ready = await read()
  const canvasId = ready.canvas_id
  assert.equal(ready.runs.length, 5)
  assert.deepEqual(ready.runs.slice(1).map(run => run.continuity.text),
    parts.slice(0, 4).map(part => part.split('\n').filter(line => line.startsWith('△')).at(-1)))
  await mark('批量设计')
  const before = await send(controls)
  assert.deepEqual(before.media_calls, [])
  assert.equal(before.group_designs.length, 5)
  assert.deepEqual(before.group_designs.flatMap(d => d.original_shots), expected)
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + canvasId)
  await page.reload()
  await button('对象参考').waitFor()
  const runUrl = path => studio + '/generation-canvases/' + canvasId + path + query
  const { document } = await send(runUrl(''))
  const after = await send(controls)
  assert.equal(after.model_invocations, before.model_invocations)
  assert.deepEqual(after.media_calls, [])
  const { objects, shots, scenes, origins } = document.storyboard
  const card = id => document.cards.find(c => c.id === id)
  assert.equal(scenes.length, 5)
  assert.equal(before.group_designs[0].shooting_notes[0].text, explanation + adaptation)
  assert.equal(document.fixed_source.delivery.scenes[0].shooting_notes[0].text, explanation + adaptation)
  assert.deepEqual(document.fixed_source.delivery.understanding.references, references)
  assert.deepEqual(document.fixed_source.delivery.understanding.mentions, mentions)
  for (const c of document.cards.filter(c => c.id !== document.fixed_source.card_id))
    assert.doesNotMatch([c.text, c.name, c.visible_result?.text].join(''), /第五集|参与屏障求解/)
  assert.deepEqual(document.fixed_source.delivery.scenes.flatMap(scene => scene.shots.map(shot => shot.original)), expected)
  assert.equal(shots.length, 15)
  assert.deepEqual(scenes.map(row => row.shot_ids.length), [4, 2, 3, 3, 3])
  assert.equal(objects.length, 9)
  for (const [index, names] of groups.entries()) {
    const matches = objects.filter(obj => obj.story_id === stories[index])
    assert.equal(matches.length, 1, names[0])
    assert.equal(card(matches[0].description_card_id).name, names[0])
    assert.ok(matches[0].appearance_id)
  }
  const byName = name => objects.find(obj => obj.story_name === name)
  assert.equal(card(byName('林渡').reference_card_id).image_binding.file_id, 'object-browser-image')
  assert.ok(shots.every(shot => !shot.object_ids.includes(byName('阿旧').object_id)))
  for (const name of ['持炮队员', '处置队']) assert.ok(shots.at(-1).object_ids.includes(byName(name).object_id))
  const units = shots.flatMap(shot => shot.segments)
  assert.deepEqual(shots[0].segments.map(segment => segment.seconds), [7, 6])
  assert.equal(units.length, 16)
  assert.ok(units.every(segment => segment.seconds > 0 && segment.seconds <= 10))
  assert.equal(before.note_prompts.length, units.length)

  for (const [i, shot] of shots.entries()) {
    const prompts = shot.segments.map(segment => card(segment.model_card_id).prompt.segments[0].text)
    assert.equal(prompts.join('').replace(/\s/g, ''), expected[i].replace(/\s/g, ''))
    assert.doesNotMatch(prompts.join(''), /第五集|参与屏障求解/)
    const sources = shot.segments.map(segment => origins[segment.model_card_id].sources[0])
    const first = sources[0].start
    const last = sources.at(-1).end
    assert.equal(raw.slice(first, last).trim(), expected[i])
    const visible = origins[shot.card_id].sources.find(source => source.field_id === 'visible_result')
    assert.equal(raw.slice(visible.start, visible.end), visible.excerpt)
    assert.ok(expected[i].includes(visible.excerpt.trim()))
  }
  await mark('交付重开')
  const metrics = { stages, identityCount: new Set(mentions.map(m => m.identity_id)).size,
    citedMentions: mentions.filter(m => m.evidence).length, appearances: [...new Set(items.map(row => row.appearance_id))],
    manualCorrections: 0, choices: { adoptStructure: 1, continuityLinks: 4, adaptation: 1, keepOriginal: 5, imageSelections: 5, confirmObjects: 1, deliver: 1 }, requests: before.model_invocations, designs: before.group_designs.length,
    prompts: before.note_prompts.length, sizes: before.text_sizes,
    members: items.length, automaticGroups,
    organizationRequests: before.organization_calls.length, repairs: before.repairs?.length || 0 }
  assert.equal(metrics.sizes.length, metrics.requests)
  assert.equal(metrics.sizes[0].full_text, 1)
  assert.ok(metrics.sizes.slice(1).every(size => size.full_text === 0))
  assert.equal(before.harness_invocations ?? 0, 0)
  writeFileSync(output + '/fresh-usage.json', JSON.stringify(metrics, null, 2))
  console.log('成员、自动归组、故事镜头、制作片段、文本请求', items.length, automaticGroups, shots.length, units.length, metrics.requests)
  const reused = await reuseJourney({ division, page, button, send, controls, chapters, query, dashboard, raw,
    mentions, references, studio, document, output, runUrl, adaptation })
  // 另建章节的分析和纯文字分镜单独验证，不混入首次交付计量。
  await page.goto(dashboard)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('另建草稿')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析原文').click()
  await page.getByText('理解尚未保存').waitFor()
  const creation = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await creation).json()).data
  assert.ok(chapter.understanding.analyzed)
  await page.goto(dashboard + '&canvases=' + chapter.id)
  await restoreDivision(page, studio, chapter.id, division)
  await button('确认划分').click()
  await button('批量提取对象').waitFor()
  const extra = chapters + '/' + chapter.id + '/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  await button('查看场次 · ' + draft.scenes[1].title).click()
  const current = await send(extra + query)
  await send(extra + '/context' + query, { revision: current.revision, scene_id: current.scenes[1].id, model_id: null }, 'PUT')
  await page.reload()
  await button('查看场次 · ' + draft.scenes[1].title).click()
  await button('跳过对象参考').click()
  await page.getByText('已跳过对象参考，可直接生成分镜').waitFor()
  await page.reload()
  await button('查看场次 · ' + draft.scenes[1].title).click()
  await button('生成本场分镜').waitFor()
  assert.equal((await send(controls)).model_invocations, before.model_invocations + reused + 1)
  await button('生成本场分镜').click()
  await progress.getByRole('button').filter({ hasText: draft.scenes[1].title }).getByText('已完成').waitFor()
  const skipped = (await send(controls)).group_designs.at(-1)
  assert.deepEqual(skipped.objects, [])
  assert.ok(!skipped.video_timing)
  await page.goto(dashboard + '&canvases=' + chapter.id)
  await button('新建画布').click()
  await page.getByText('直接创建', { exact: true }).click()
  await page.waitForURL('**/chapters/' + chapter.id + '/canvases/*')
  const direct = await send(studio + '/generation-canvases/' + page.url().split('/').pop() + query)
  assert.equal(direct.document.cards.length, 1)
  assert.equal(direct.document.cards[0].text, raw)
  assert.equal((await send(controls)).media_calls.length, 0)
  if (process.env.CANVAS_TEST_RUN_VIDEO === '1') {
    const { submit, history } = videoReceipts({ send, controls, runUrl, output, front, side })
    const expectedImages = [front, null, front, front, side, side, null, front, null, front, front, front, null, front, null]
    for (const [i, shot] of shots.entries()) {
      for (const segment of shot.segments) {
        await submit(card(segment.model_card_id), expectedImages[i] ? [expectedImages[i][1]] : [])
      }
    }
    assert.equal(history.size, 16)
    for (const call of (await send(controls)).media_calls) assert.doesNotMatch(call.body.prompt, /第五集|参与屏障求解/)
  }
} finally {
  await cleanup()
}
