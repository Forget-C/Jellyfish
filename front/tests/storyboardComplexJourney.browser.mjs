import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-complex-', port: 5653, apiPort: 9653, env: {
    CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_TEST_INPUT_TOKENS: '22000', CANVAS_TEST_MEASURE_TEXT: '1',
  },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
try {
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const path = studio + '/chapters/complex/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const cross = path + '/cross-scene-objects' + query
  const overview = () => send(cross)
  const until = async predicate => {
    for (let i = 0; i < 120; i++) {
      if (await predicate()) return
      await delay(150)
    }
    assert.fail('未等到预期状态')
  }
  const started = Date.now()
  const steps = []
  const mark = async (stage, counts) => {
    steps.push({ stage, counts, elapsedMs: Date.now() - started, requests: (await send(controls)).model_invocations })
    console.log(stage)
  }
  const record = async stage => {
    const { items } = await overview()
    const groups = rows => new Set(rows.map(item => item.candidate.kind + ':' + (item.story_id || item.candidate.id))).size
    const counts = [items.length, groups(items), groups(items.filter(item => !item.adopted && !item.match_ids?.length && item.reason_code !== 'updated'))]
    await mark(stage, counts)
  }

  const mirror = '林渡看见镜中少年和老年的自己。'
  const engineer = '左眉有疤的工程师负责调试设备。'
  const extra = '怀表与实体键条同时落地。'
  const notes = '场记：终端全程留在工位。'
  // 使用新提取任务生成分散成员。长描述让人物与道具在独立批次中核对。
  const roster = [8, 11, 11, 11, 11, 13].map((count, i) => Array.from({ length: count }, (_, j) => ({
    name: j === 0 ? '异怪' : j === 1 ? '旧椅子' : j === 2 ? '保安' : '第' + i + '队队员' + j,
    excerpt: j === 0 ? '异怪从屏幕探出。' : j === 1 ? '旧椅子倒地。' : j === 2 ? '保安查看工牌。' : '第' + i + '队队员' + j + '举起盾牌。',
    kind: j === 1 ? 'prop' : 'character', description: j === 1 ? '深色木椅，椅背布满刮痕。' : j === 0 ? '皮肤呈灰绿色。' : '黑色制服，佩戴银色工牌。'.repeat(56),
  })))
  roster[0][3] = { name: '林渡', excerpt: mirror, kind: 'character', local_group: '镜中人' }
  roster[1].splice(4, 2, ...['完好', '破裂'].map(appearance_name => ({
    kind: 'prop', name: '大屏', excerpt: '大屏从完好变为破裂。', appearance_name, appearance_kind: 'condition', local_group: '大屏',
  })))
  roster[2][0].local_group = '异怪'
  roster[2].push({ ...roster[2][0], excerpt: '异怪握紧拳头。' })
  const bridge = '制服男走近。窗边人是制服男。窗边人正是林渡。'
  const parts = roster.map((rows, i) => (i === 5 ? notes : '甲组。' + i + '号工位。')
    + (i === 1 || i === 2 ? engineer : '') + [...new Set(rows.map(row => row.excerpt))].join('') + (i === 0 ? extra : i === 4 ? bridge : ''))
  const raw = parts.join('')
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(studio + '/chapters', { id: 'complex', project_id: 'canvas-project', title: '工位', index: 0, raw_text: raw,
    source_identities: ['林渡', '第1队队员3'].map((name, i) => ({
      id: ['lin', 'guard'][i], name, start: raw.indexOf(name), end: raw.indexOf(name) + name.length,
      excerpt: name, source: 'manual', mentioned_only: false,
    })) })
  const chapter = studio + '/chapters/complex'
  const edit = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await page.getByRole('button', { name: /工位 · 编辑章节/ }).click()
  }
  await edit()
  await page.waitForLoadState('networkidle')
  await button('故事理解').click()
  await button('故事身份').click()
  const names = page.getByRole('textbox', { name: '故事身份名称', exact: true })
  await button('合并身份').first().click()
  await page.getByRole('textbox', { name: '调整理由' }).fill('试合并，随后撤销')
  await button('预览影响').click()
  await page.getByText('试合并，随后撤销', { exact: true }).first().waitFor()
  const confirmIdentity = page.getByRole('dialog', { name: '合并身份' }).getByText('确认到草稿', { exact: true })
  await confirmIdentity.click().catch(async error => {
    console.log((await page.locator('body').innerText()).slice(-500))
    throw error
  })
  await button('撤销调整').waitFor()
  assert.equal(await names.count(), 1)
  await button('撤销调整').click()
  assert.equal(await names.count(), 2)
  assert.equal((await send(controls)).model_invocations ?? 0, 0)
  const classifications = [raw.slice(0, raw.indexOf(bridge)), bridge, parts[5]].map(excerpt => ({ excerpt, category: '剧情正文' }))
  classifications[1].mentions = [
    { excerpt: '制服男', name: '制服男', kind: '描述', target: '窗边人',
      clues: [{ kind: '直接', condition: '后文点明', quote: '窗边人是制服男。' }] },
    { excerpt: '窗边人', name: '窗边人', kind: '描述', target: 'i1',
      clues: [{ kind: '直接', condition: '明示身份', quote: '窗边人正是林渡。' }] },
  ]
  await send(controls, { sample_analysis: { classifications } })
  await edit()
  await button('分析原文').click()
  await page.getByText('理解尚未保存').waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await send(controls, { sample_analysis: null })
  assert.deepEqual((await send(chapter)).source_identities.map(row => row.name), ['林渡', '第1队队员3'])
  let end = 0
  let draft = await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '工位' + i, span: { start: end, end: end += part.length } })),
  }, 'PUT')
  assert.deepEqual(draft.adopted_understanding.mentions.map(row => row.identity_id), ['lin', 'lin'])
  await record('章节分析与划分')
  const add = async (i, name, excerpt, appearance, parent) => {
    const start = parts[i].indexOf(excerpt)
    draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'object',
      scene_id: 's' + i, object_action: 'add', object_id: 'member', object_kind: 'character', object_name: name,
      object_description: '人工保留' + (appearance || name), expected_impact: draft.object_impact,
      choices: { member: i === 0 && !parent ? 'object-browser-character' : null },
      expected_images: i === 0 && !parent ? { member: 'object-browser-image' } : {},
      appearance_name: appearance, story_ids: parent ? { member: parent.id } : {},
      object_span: { start, end: start + excerpt.length },
    }, 'PUT')
    return draft.contexts['s' + i].objects.at(-1)
  }
  const young = await add(0, '林渡', mirror, '少年')
  const old = await add(0, '林渡', mirror, '老年', young)
  roster[0][3].story_id = young.id
  await add(1, '工程师', engineer)
  await add(2, '工程师', engineer)
  await send(controls, { organization_sources: Object.fromEntries(parts.map((text, i) => [text, roster[i]])),
    report_mode: 'empty', storyboard_release: 100, storyboard_recheck_release: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=complex')
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const configure = page.url()
  await button('批量提取对象').click()
  await page.getByText('重新提取全部可执行场次').click()
  await button('重新提取（6 场）').click()
  await until(async () => (await overview()).report)
  const before = await overview()
  const original = await read()
  await record('原始')
  const grouped = (overview, name) => new Set(overview.items.filter(row => row.candidate.name === name)
    .map(row => row.story_id || row.candidate.id)).size
  for (const name of ['异怪', '旧椅子']) assert.equal(grouped(before, name), 6)
  assert.equal(before.items.filter(row => row.scene_id === 's2' && row.candidate.name === '异怪').length, 1)
  assert.equal(before.items.filter(row => row.scene_id === 's5' && !row.adopted).length, 13)
  assert.deepEqual(new Set(before.items.find(row => row.reason_code === 'match_required').match_ids), new Set([young.id, old.id]))
  const last = original.scenes[5]
  await button('场次划分').click()
  const convert = async () => {
    await button('场次 6 操作').click()
    await page.getByRole('menuitem', { name: '转为说明' }).click()
    await page.getByRole('dialog', { name: '转为说明' }).getByText(/13 个候选/).waitFor()
    await button('预览转换').click()
  }
  await convert()
  await button('撤回转换').click()
  assert.deepEqual((await overview()).items, before.items)
  await convert()
  await button('放弃修改').click()
  assert.deepEqual((await overview()).items, before.items)
  await convert()
  await button('确认修改').click()
  await button('原文与解释').click()
  const converted = await read()
  assert.equal(converted.scenes.length, 5)
  assert.deepEqual(converted.source_notes[0].span, last.span)
  const members = rows => rows.map(({ candidate, scene_id, task_id, image_file_id, adopted }) =>
    ({ candidate, scene_id, task_id, image_file_id, adopted }))
  assert.deepEqual(members((await overview()).items), members(before.items.filter(row => row.scene_id !== last.id)))
  await record('场记转说明')
  assert.equal(converted.raw_text, raw)
  const explanation = '终端全程留在工位'
  await send(controls, { sample_division: {
    shooting_notes: [{ text: explanation, source_numbers: [1], scene_numbers: [1], kind: 'explicit' }],
  } })
  await button('提炼解释').click()
  await page.getByRole('checkbox', { name: /终端|场记/ }).first().check()
  await button('开始提炼').click()
  await button('应用提炼结果').click()
  await until(async () => (await read()).shooting_notes[0]?.text === explanation)
  assert.deepEqual((await read()).contexts, converted.contexts)
  await page.goto(configure)
  await record('独立提炼')
  const rows = (await overview()).items

  // 人工拆开两名保安，随后让未确认的异怪与旧椅子自动归组，已确认的工程师只能建议。
  const guards = rows.filter(row => row.candidate.name === '保安').slice(0, 2)
  const [first, second] = guards.map(row => row.candidate.id)
  await send(cross, { revision: (await read()).revision, decisions: Object.fromEntries(guards.map(row => [
    row.candidate.id, { story_id: first, task_id: row.task_id },
  ])) })
  await send(cross, { revision: (await read()).revision, decisions: {},
    adjustment: { source_id: first, member_ids: [second], name: '另一位保安' } })
  const split = await read()
  assert.equal(split.contexts.s0.objects[0].image_file_id, 'object-browser-image')
  const pair = data => data.items.filter(row => [first, second].includes(row.candidate.id)).map(row => row.story_id)
  const independent = pair(await overview())
  assert.equal(independent.length, 2)
  assert.notEqual(...independent)
  await send(controls, { sample_division: null, report_mode: 'complex', fail_props: true })
  await page.reload()
  await button('全场对象管理').click()
  await page.getByRole('button', { name: /^(重新整理|归属依据有变化)$/ }).click()
  await button('开始整理').click()
  await button('重试失败范围').filter({ visible: true }).first().waitFor()
  const failed = await overview()
  await record('人工拆分与局部失败')
  const batches = (await send(controls)).organization_calls.length
  await send(controls, { fail_props: false })
  await button('重试失败范围').filter({ visible: true }).first().click()
  await until(async () => !Object.keys((await read()).organization_tasks).length)
  const retried = await overview()
  await record('自动整理')
  for (const name of ['异怪', '旧椅子']) assert.equal(grouped(retried, name), 1)
  assert.equal(grouped(retried, '工程师'), 2)

  const retry = (await send(controls)).organization_calls.slice(batches)
  assert.equal(retry.length, 1)
  assert.ok(retry[0].organization_members.every(row => row.kind === 'prop'))
  assert.deepEqual([failed.undo.count, retried.undo.count], [4, 8])
  const other = await device({ viewport: { width: 1440, height: 900 } })
  track(other)
  await other.goto(page.url())
  const press = name => other.getByRole('button', { name, exact: true }).click()
  await press('接管编辑')
  await press('最近整理报告')
  await press('撤销上次整理')
  await press('确认撤销')
  await until(async () => !(await overview()).undo)
  const restored = await overview()
  assert.deepEqual(pair(restored), independent)
  assert.deepEqual((await read()).contexts.s0.objects, split.contexts.s0.objects)
  for (const name of ['异怪', '旧椅子']) assert.equal(grouped(restored, name), 5)
  await record('跨设备撤销')
  assert.equal(steps.at(-1).requests, steps.at(-2).requests)
  await press('返回对象')
  await other.getByRole('button', { name: /^(重新整理|归属依据有变化)$/ }).click()
  await press('开始整理')
  await until(async () => (await overview()).undo?.count === 8)
  const automatic = await overview()
  assert.ok(automatic.report.entries.some(row => row.name === '工程师' && row.reason === 'suggestion'))
  assert.equal(grouped(automatic, '工程师'), 2)
  await record('再次整理')
  await press('最近整理报告')
  await press('应用建议（1）')
  await until(async () => (await read()).revision > automatic.revision)
  await record('人工应用')

  const applied = await overview()
  assert.deepEqual(pair(applied), independent)
  const actors = applied.items.filter(row => row.candidate.name === '工程师')
  assert.equal(actors[0].story_id || actors[0].candidate.id, actors[1].story_id || actors[1].candidate.id)
  const cast = applied.items.filter(row => ['异怪', '旧椅子'].includes(row.candidate.name))
  assert.equal(cast.length, 10)
  const prepared = await send(cross, { revision: applied.revision, decisions: Object.fromEntries(cast.map(row => [
    row.candidate.id, { story_id: row.story_id || row.candidate.id, task_id: row.task_id },
  ])) })
  assert.deepEqual(prepared.contexts.s0.objects.slice(0, 2), split.contexts.s0.objects.slice(0, 2))
  assert.deepEqual(prepared.object_task_ids, converted.object_task_ids)
  // 只在第一场结尾漏标怀表，续修不得重做整场。
  const shots = Object.fromEntries(parts.slice(0, 5).map((text, i) => {
    const members = prepared.contexts['s' + i].objects
    const chair = members.find(row => row.name === '旧椅子')
    const actors = members.filter(row => row.kind === 'character').map(row => row.id)
    const start = text.indexOf('旧椅子倒地。')
    const end = text.indexOf('保安查看工牌。')
    return [text, [text.slice(0, start), text.slice(start, end), text.slice(end)].map((excerpt, n) => ({
      id: 'shot' + n, excerpt, estimated_seconds: 5,
      object_ids: n === 1 ? [chair.id] : n === 2 && i === 0 ? ['watch'] : actors,
      visible_result: { state: 'proposal', text: excerpt },
    }))]
  }))
  await send(controls, { group_shots: shots, group_missed: { [parts[0]]: [
    { id: 'watch', name: '怀表', kind: 'prop', excerpt: extra, importance: 'required' },
  ] } })
  await other.goto(configure)
  await press('生成本场分镜')
  await press('查看怀表补漏详情')
  const [initial] = (await read()).runs
  assert.equal(initial.review_status, 'blocked')
  await press('确认并继续修复')
  await until(async () => (await read()).runs[0].review_status === 'passed')
  const [updated] = (await read()).runs
  assert.notEqual(updated.task_id, initial.task_id)
  assert.deepEqual(updated.shots, initial.shots)
  assert.equal((await send(controls)).group_designs.length, 1)
  const repaired = await read()
  await record('补漏续修')
  await edit()
  const revised = raw.replace('窗边人正是林渡', '窗边人走进大厅')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(revised)
  await button('故事理解').click()
  await button('故事身份').click()
  await page.getByText('改稿影响', { exact: true }).click()
  await page.getByText('所依赖的窗边人归属失效，身份待定', { exact: false }).first().waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await other.reload()
  await press('预览同步影响')
  const impact = await send(path + '/sync-preview' + query)
  assert.deepEqual(impact.direct, ['s4'])
  assert.deepEqual(impact.results, [])
  const changed = original.scenes[4].span
  assert.deepEqual(impact.unresolved, [changed.start + '-' + changed.end])
  await other.getByLabel('新版起始字').fill(String(changed.start + 1))
  await other.getByLabel('新版结束字').fill(String(changed.end))
  await press('增量同步')
  await until(async () => (await read()).raw_text === revised)
  const synced = await read()
  const mentions = synced.adopted_understanding.mentions
  assert.deepEqual(mentions.map(row => row.excerpt), ['制服男', '窗边人'])
  assert.ok(mentions.every(row => row.identity_id !== 'lin' && row.question && !row.evidence))
  assert.deepEqual(synced.adopted_understanding.identities, draft.adopted_understanding.identities)
  assert.equal(synced.runs[0].task_id, updated.task_id)
  assert.deepEqual(synced.runs[0].shots, updated.shots)
  assert.deepEqual(pair(await overview()), independent)
  assert.deepEqual(synced.contexts.s0.objects, repaired.contexts.s0.objects)
  await record('改稿同步')
  assert.equal(steps.at(-1).requests, steps.at(-2).requests)
  const revisedScene = parts[4].replace('窗边人正是林渡', '窗边人走进大厅')
  const lastShots = shots[parts[4]]
  const excerpt = revisedScene.slice(revisedScene.indexOf('保安查看工牌。'))
  shots[revisedScene] = [...lastShots.slice(0, 2), { ...lastShots[2], excerpt, visible_result: { state: 'proposal', text: excerpt } }]
  await send(controls, { group_shots: shots, revised_sample: revised })
  await press('拍摄准备')
  await press('生成剩余分镜（4 场）')
  await other.getByRole('button', { name: '创建画布', exact: true }).waitFor({ timeout: 30000 })
  const ready = await read()
  const calls = await send(controls)
  assert.equal(calls.group_designs.length, 5)
  assert.ok(calls.group_designs.some(scene => scene.script_text === revisedScene))
  assert.doesNotMatch(JSON.stringify(calls.group_designs), /窗边人正是林渡/)
  assert.equal(calls.text_sizes.length, calls.model_invocations)
  assert.deepEqual(calls.media_calls, [])
  await record('其余四场设计')
  await press('创建画布')
  await until(async () => {
    const status = await read()
    assert.equal(status.delivery_failed, false)
    assert.ok(!status.runs?.some(run => run.error), status.runs?.find(run => run.error)?.error)
    return status.delivered
  })
  await other.waitForURL('**/canvases/' + ready.canvas_id)
  await other.reload()
  await other.getByRole('button', { name: '对象参考' }).waitFor()
  const { document } = await send(studio + '/generation-canvases/' + ready.canvas_id + query)
  const { scenes, objects, shots: delivered } = document.storyboard
  assert.equal(document.fixed_source.chapter_version, synced.source_version)
  assert.equal(document.cards.find(card => card.id === document.fixed_source.card_id).text, revised)
  assert.equal(scenes[0].task_id, updated.task_id)
  for (const origin of Object.values(document.storyboard.origins)) {
    for (const source of origin.sources.filter(source => source.card_id === document.fixed_source.card_id)) {
      assert.equal(source.source_version, synced.source_version)
      assert.equal(revised.slice(source.start, source.end), source.excerpt)
    }
  }
  assert.equal(scenes.length, 5)
  assert.equal(delivered.length, 15)
  const lin = objects.filter(row => row.story_id === young.id)
  assert.deepEqual(lin.map(row => row.appearance_name).sort(), ['少年', '老年'])
  const reference = lin.find(row => row.appearance_name === '少年').reference_card_id
  assert.equal(document.cards.find(card => card.id === reference).image_binding.file_id, 'object-browser-image')
  assert.equal(objects.filter(row => row.story_name === '工程师').length, 1)
  for (const id of independent) assert.ok(objects.some(object => object.story_id === id))
  assert.deepEqual(document.fixed_source.delivery.understanding.mentions, mentions)
  const watch = objects.find(row => row.story_name === '怀表')
  assert.ok(delivered[2].object_ids.includes(watch.object_id))
  await mark('交付重开')
  assert.ok(calls.text_sizes.every(size => Number.isInteger(size.full_text)))
  const metrics = { steps, manualCorrections: 2, corrections: { sceneToNote: 1, missedObject: 1 },
    retries: retry.length, directScenes: impact.direct.length,
    choices: { identityUndo: 1, split: 1, appearance: 2, reference: 1, organizationUndo: 1, applySuggestion: 1, deliver: 1 },
    shots: delivered.length, requests: calls.model_invocations, designs: calls.group_designs.length,
    prompts: calls.note_prompts.length, sizes: calls.text_sizes }
  writeFileSync(output + '/complex-usage.json', JSON.stringify(metrics, null, 2))
  console.log(steps, calls.model_invocations)
  assert.equal((await send(controls)).model_invocations, calls.model_invocations)
} finally { await cleanup() }
