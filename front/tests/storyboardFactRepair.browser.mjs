import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-fact-repair-', port: 5430, apiPort: 9430,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const path = chapters + '/planning/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const action = '工程师迅速收回右手。'
  const raw = '甲组。' + action + '工程师转身。'
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  await send(path + query, { revision: 0, stage: 'configure', name: '按确认依据生成',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's0', title: '镜前', span: { start: 0, end: raw.length } }] }, 'PUT')

  const fact = (text, excerpt = action) => ({ state: 'fact', text, excerpt })
  const shot = { id: 'return', excerpt: raw, estimated_seconds: 5,
    narrative_role: fact('低角度跟拍', '工程师转身。'),
    beat: fact('工程师迅速将右手收回'), visible_result: { state: 'proposal', text: '他迅速把右手收了回来' } }
  await send(controls, { group_shots: { [raw]: [shot] } })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  await button('生成本场分镜').click()
  for (let i = 0; i < 80; i++) {
    if ((await read()).runs[0]?.history.pending_question || (await send(controls)).reviewed_shots) break
    await page.waitForTimeout(200)
  }
  const reviewed = (await send(controls)).reviewed_shots?.[0]
  assert.ok(reviewed, JSON.stringify((await read()).runs[0]?.history))
  assert.equal(reviewed.beat.text, action)
  assert.equal(reviewed.beat.state, 'fact')
  assert.equal(reviewed.visible_result.text, shot.visible_result.text)
  assert.equal(reviewed.narrative_role.state, 'proposal')
  assert.equal(reviewed.narrative_role.text, '低角度跟拍')
  assert.equal(reviewed.narrative_role.excerpt, '工程师转身。')
  await button('创建画布').waitFor()

  async function rejected(fields, note) {
    const id = crypto.randomUUID()
    const endpoint = chapters + '/planning/storyboard-drafts/' + id
    const draft = await send(endpoint + query, { revision: 0, stage: 'configure',
      source_version: createHash('sha256').update(raw).digest('hex'),
      scenes: [{ id: 's0', title: '镜前', span: { start: 0, end: raw.length } }] }, 'PUT')
    if (note) await send(endpoint + '/context' + query, { revision: draft.revision, scene_id: 's0',
      model_id: 'story-video-model', note }, 'PUT')
    await send(controls, { group_shots: { [raw]: [{ ...shot, ...fields }] } })
    const before = (await send(controls)).storyboard_review_calls
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=planning&draft=' + id)
    await button('生成本场分镜').click()
    for (let i = 0; i < 80; i++) {
      const run = (await send(endpoint + query)).runs[0]
      if (run?.history.pending_question || run?.history.failure) {
        assert.equal((await send(controls)).storyboard_review_calls, before)
        assert.equal(await button('创建画布').count(), 0)
        return
      }
      await page.waitForTimeout(150)
    }
    assert.fail('无法证明一致的事实或与要求冲突的设计不得放行')
  }
  await rejected({ beat: fact('工程师迅速将左手收回') })
  await rejected({ beat: fact('司机迅速将右手收回') })
  await rejected({ beat: fact('工程师因被电击才迅速收回右手') })
  await rejected({ beat: fact('低角度跟拍并揭露真正凶手') })
  await rejected({}, '全程锁死三脚架，画面保持静止。')
} finally { await cleanup() }
