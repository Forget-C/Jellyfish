import assert from 'node:assert/strict'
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
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await page.getByLabel('画布名称').fill('同一草稿交付')
  await page.getByLabel('画布名称').press('Enter')
  await page.getByText('已保存', { exact: true }).waitFor()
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
  const opening = parts[0].trim().split('镜 1-01-02')[0].trim()
  const cut = opening.indexOf('△对白空一拍')
  assert.ok(cut > 0)
  const boundary = { position: '检测台前', facing: '工程师', held_objects: '无', motion: '说完停顿', sound: '通风声' }
  await send(controls, {
    group_production: [{ id: 's0', segments: [
      { id: 'report', excerpt: opening.slice(0, cut), seconds: 7, ratio: '16:9', mode: 'subject_reference', end_state: boundary },
      { id: 'disconnect', excerpt: opening.slice(cut), seconds: 6, ratio: '16:9', mode: 'subject_reference',
        start_state: boundary, cut_reason: '对白之间停顿' },
    ] }],
    sample_division: {
      scenes: parts.map((excerpt, i) => ({ title: '样本' + i, purpose: '叙事场次', excerpt: excerpt.trim(), ...(i && { predecessor_number: i, continuity_reason: '连续行动' }) })),
      source_notes: [{ category: 'production', excerpt: header }, { category: 'continuity', excerpt: note.trim() }],
      shooting_notes: [{ text: explanation, source_numbers: [2], scene_numbers: [1], kind: 'explicit' }],
    },
    organization_sources: Object.fromEntries(parts.map((text, i) => [text.trim(), roster[i]])),
    storyboard_release: 100,
  })
  await button('智能划分').click()
  await button('放弃候选').waitFor({ timeout: 9000 })
  await button('确认划分').click()
  await button('查看场次 · 样本0').waitFor()
  const draft = await read()
  assert.equal(draft.scenes.length, 5)
  assert.ok(draft.source_notes.some(({ span }) => raw.slice(span.start, span.end) === note.trim()))
  assert.equal(draft.shooting_notes[0].text, explanation)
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
  await send(cross, { revision: initial.revision, expected_impact: initial.object_impact,
    decisions: Object.fromEntries(items.map(({ candidate, task_id, story_id }) => [candidate.id, {
      task_id, story_id: story_id || candidate.id,
      ...candidate.name === '林渡' && { asset_id: 'object-browser-character', image_file_id: 'object-browser-image', reference_changed: true },
    }])) })
  await page.goto(configure.href)
  await button('查看场次 · 样本0').click()
  await button('生成本场分镜').click()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: '样本0' }).getByText('已完成').waitFor()
  await button('分镜配置').click()
  await button('加入生成队列（4 场）').click()
  await button('查看生成明细').click()
  await button('创建画布').waitFor()
  const ready = await read()
  const canvasId = ready.canvas_id
  assert.equal(ready.runs.length, 5)
  assert.deepEqual(ready.runs.slice(1).map(run => run.continuity.text),
    parts.slice(0, 4).map(part => part.split('\n').filter(line => line.startsWith('△')).at(-1)))
  const before = await send(controls)
  assert.deepEqual(before.media_calls, [])
  assert.equal(before.group_designs.length, 5)
  assert.equal(before.group_designs[0].shooting_notes[0].text, explanation)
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
  assert.equal(scenes[0].shooting_notes[0].text, explanation)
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
  assert.equal(before.note_prompts.length, units.length)
  const expected = parts.flatMap(part => part.trim().split(/(?=镜 1-0[1-5]-0[2-4])/).map(text => text.trim()))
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
  const metrics = { requests: before.model_invocations, designs: before.group_designs.length,
    prompts: before.note_prompts.length, sizes: before.text_sizes,
    members: items.length, automaticGroups,
    organizationRequests: before.organization_calls.length, repairs: before.repairs?.length || 0 }
  assert.equal(metrics.sizes.length, metrics.requests)
  writeFileSync(output + '/fresh-usage.json', JSON.stringify(metrics, null, 2))
  console.log('成员、自动归组、故事镜头、制作片段、文本请求', items.length, automaticGroups, shots.length, units.length, metrics.requests)
  const image = 'data:image/png;base64,' + readFileSync(output + '/media/asset.png', 'base64')
  const images = { 'object-browser-image': image }
  const history = new Map()
  const submit = async (model, expected) => {
    const index = history.size
    const checked = await send(runUrl('/precheck'), { card_id: model.id })
    assert.ok(checked.can_run, JSON.stringify(checked.diagnostics))
    const { subjects } = checked.input.video_media
    assert.deepEqual(subjects.flatMap(group => group.media.map(item => item.file_id)), expected)
    const result = await send(runUrl('/runs'), { preview_token: checked.preview_token, request_id: crypto.randomUUID() })
    for (let i = 0; i < 100; i++) {
      const run = (await send(runUrl('/runtime'))).runs.find(row => row.id === result.run_id)
      if (run.lifecycle === 'finished') {
        assert.equal(run.nodes[0].status, 'succeeded', JSON.stringify(run.nodes[0]).slice(-850))
        assert.equal(run.nodes[0].card_id, model.id)
        history.set(result.run_id, run.nodes[0].basis)
        break
      }
      await delay(150)
    }
    assert.ok(history.has(result.run_id), 'video did not finish')
    const { media_calls } = await send(controls)
    assert.equal(media_calls.length, index + 1)
    const { body } = media_calls[index]
    assert.ok(body.prompt.startsWith(model.prompt.segments[0].text))
    assert.deepEqual(body.subjects, subjects.map(({ name, media }) => ({
      name, images: media.map(item => images[item.file_id]),
    })))
  }
  for (const index of [0, 4]) {
    const segment = document.storyboard.shots[index].segments[0]
    await submit(document.cards.find(row => row.id === segment.model_card_id), ['object-browser-image'])
  }
} finally {
  await cleanup()
}
