import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-repair-links-', port: 5735, apiPort: 9735,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const newPath = (chapter = 'chain') => studio + '/chapters/' + chapter + '/storyboard-drafts/' + crypto.randomUUID()
  let path
  const query = '?project_id=canvas-project'
  const wait = async check => {
    let draft
    for (let i = 0; i < 100; i++) {
      draft = await send(path + query)
      if (check(draft)) return draft
      await page.waitForTimeout(200)
    }
    assert.fail(JSON.stringify(draft.runs.map(r => [r.scene_id, r.status, r.review_status, r.error, r.backfill])))
  }
  // 第二场的同一句话提到两件道具，只有其中一个能通过形象区分同名制作对象。
  path = newPath('props')
  const firstScene = '甲组。来客的怀表入镜。'
  const second = '乙组。兄长回头，怀表和铜匣同时落地。'
  const script = firstScene + second
  await send(studio + '/chapters', { id: 'props', project_id: 'canvas-project', title: '道具', index: 2, raw_text: script,
    source_identities: [{ id: 'guest', name: '来客', start: 3, end: 5, excerpt: '来客', mentioned_only: false,
      source: 'manual', aliases: [{ start: firstScene.length + 3, end: firstScene.length + 5, excerpt: '兄长' }] }] })
  let draft = await send(path + query, { revision: 0, name: '跨场补漏', stage: 'configure',
    scenes: [{ id: '1', title: '前场', span: { start: 0, end: firstScene.length } },
      { id: '2', title: '后场', span: { start: firstScene.length, end: script.length } }],
    source_version: createHash('sha256').update(script).digest('hex') }, 'PUT')
  for (const appearance_name of ['金色', '银色']) {
    draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'object', scene_id: '1',
      object_action: 'add', object_id: 'watch', object_kind: 'prop', object_name: '怀表',
      appearance_name, choices: { watch: null } }, 'PUT')
  }
  const silver = draft.contexts['1'].objects[1]
  draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'object', scene_id: '1',
    object_action: 'add', object_id: 'guest', object_kind: 'character', object_name: '来客',
    object_span: { start: 3, end: 5 }, choices: { guest: null } }, 'PUT')
  const guest = draft.contexts['1'].objects[2]
  await send(controls, {
    storyboard_recheck_release: true, group_missed: { [second]: [...['怀表', '铜匣'].map((name, i) => ({ id: 'prop' + i, name, kind: 'prop',
      excerpt: second, appearance: i ? undefined : '银色', importance: 'required' })),
      { id: 'brother', name: '兄长', appearance: '青年', kind: 'character', excerpt: '兄长', importance: 'required' }] },
    group_shots: { [second]: [{ id: 'fall', excerpt: second, estimated_seconds: 5, object_ids: ['prop0', 'prop1', 'brother'],
      visible_result: { state: 'fact', text: second, excerpt: second } }] },
  })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('跨场补漏').click()
  await button('生成分镜（2 场）').click()
  const result = await wait(d => d.runs.find(r => r.scene_id === '2')?.review_status === 'blocked')
  const review = result.runs.find(r => r.scene_id === '2')
  assert.equal(review.shots[0], second)
  const { items } = await send(path + '/cross-scene-objects' + query)
  const props = items.filter(row => row.scene_id === '2' && row.candidate.kind === 'prop')
  assert.deepEqual(props.map(row => row.candidate.name).sort(), ['怀表', '铜匣'])
  const watch = props.find(row => row.candidate.name === '怀表')
  assert.equal(watch.adopted, false)
  assert.equal(watch.story_id, silver.story_id || silver.id)
  assert.equal(watch.appearance_id, silver.appearance_id)
  const brother = items.find(row => row.candidate.name === '兄长')
  assert.equal(brother.story_id, guest.story_id || guest.id)
  const first = '甲组。怀表落地。'
  const last = '小陈拿起铜匣。'
  const raw = first + last
  const raw_text = raw + '转身。站定。'
  const scenes = [raw, '转身。', '站定。'].map((text, i) => ({
    id: String(i+1), title: '第' + (i+1) + '场', predecessor_id: i === 1 ? '1' : null,
    span: { start: raw_text.indexOf(text), end: raw_text.indexOf(text) + text.length },
  }))
  await send(studio + '/chapters', { id: 'chain', project_id: 'canvas-project', title: '承接', index: 1, raw_text })
  const start = async (title, required) => {
    path = newPath()
    await send(path + query, { revision: 0, name: title, stage: 'configure', scenes,
      source_version: createHash('sha256').update(raw_text).digest('hex') }, 'PUT')
    const actor = await send(path + '/context' + query, { revision: (await send(path + query)).revision, scope: 'object', scene_id: '1',
      object_action: 'add', object_id: 'chen', object_kind: 'character', object_name: '小陈', appearance_name: '成年', choices: { chen: null } }, 'PUT')
    const id = actor.contexts['1'].objects[0].id
    if (required === 0) {
      await send(path + '/context' + query, { revision: actor.revision, scope: 'object', scene_id: '1',
        object_action: 'add', object_id: 'chen', object_kind: 'character', object_name: '小陈',
        appearance_name: '少年', story_ids: { chen: id }, choices: { chen: null } }, 'PUT')
    }
    await send(controls, { storyboard_recheck_release: true,
      group_missed: { [raw]: ['怀表', '铜匣'].map((name, i) => ({ id: 'prop' + i, name, kind: 'prop',
        excerpt: i ? last : '怀表落地。', importance: i === required ? 'required' : 'optional' })) },
      group_shots: { [raw]: [first, last].map((excerpt, i) => ({
        id: 'shot' + i, excerpt, estimated_seconds: 5, object_ids: ['prop' + i, id],
        visible_result: { state: 'fact', text: excerpt, excerpt },
      })) },
    })
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText(title).click({ timeout: 3000 })
    await button('生成分镜（3 场）').click()
  }
  await start('承接修复')
  const initial = await wait(d => d.runs.filter(r => r.status === 'succeeded').length === 3)
  const repair = async (name, prior) => {
    await page.reload()
    await page.getByRole('navigation', { name: '场次进度' }).getByRole('button').filter({ hasText: '第1场' }).click({ timeout: 7000 })
    await button('查看' + name + '补漏详情').click({ timeout: 5000 })
    await button('确认并继续修复').click()
    return wait(d => d.runs[0]?.task_id !== prior.task_id && d.runs[0]?.status === 'succeeded')
  }
  const unchanged = await repair('怀表', initial.runs[0])
  assert.deepEqual(unchanged.runs.slice(1), initial.runs.slice(1))
  assert.deepEqual((await send(path + query)).runs[0].repair_impact, { unchanged: true, scenes: ['第2场'] })
  const changed = await repair('铜匣', unchanged.runs[0])
  assert.deepEqual(changed.runs.map(r => r.scene_id), ['1', '3'])
  assert.equal(changed.runs[1].task_id, initial.runs[2].task_id)
  await page.reload()
  await page.getByRole('navigation', { name: '场次进度' }).getByRole('button').filter({ hasText: '第1场' }).click()
  await page.getByText('承接依据有变化或无法核实，请重新核对 · 第2场').waitFor({ timeout: 5000 })
  await start('承接交付')
  const next = await wait(d => d.runs.filter(r => r.status === 'succeeded').length === 3)
  const ready = await repair('怀表', next.runs[0])
  await send(path + '/deliver' + query, { revision: ready.revision, canvas_id: ready.canvas_id,
    task_ids: ready.runs.map(r => r.task_id) })
  await start('保留等待', 0)
  const blocked = await wait(d => d.runs[0]?.review_status === 'blocked')
  assert.deepEqual(blocked.waiting_scene_ids, ['2'])
  await repair('怀表', blocked.runs[0])
  const resumed = await wait(d => d.runs.filter(r => r.status === 'succeeded').length === 3)
  assert.equal(resumed.runs[1].continuity.task_id, resumed.runs[0].task_id)
  const [member, young] = resumed.contexts['1'].objects
  const corrected = await send(path + '/revise' + query, { revision: resumed.revision, task_id: resumed.runs[0].task_id,
    action: 'appearance', number: 2, shot_id: 'shot1', source_object_id: member.id, target_object_id: young.id })
  assert.deepEqual(corrected.runs.map(r => r.scene_id), ['1', '3'])
  await start('撤销等待', 1)
  const stale = await wait(d => d.runs[0]?.review_status === 'blocked')
  assert.deepEqual(stale.waiting_scene_ids, ['2'])
  const removed = await repair('铜匣', stale.runs[0])
  assert.deepEqual(removed.waiting_scene_ids, [])
  assert.deepEqual(removed.runs.map(r => r.scene_id), ['1', '3'])
} finally { await cleanup() }
