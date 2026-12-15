import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-revelation-', port: 5928, apiPort: 9928,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const path = chapters + '/mystery/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const early = '甲组。神秘人蒙面，右手受伤，靠着旧椅子。'
  const later = '乙组。神秘人摘下面具，原来是阿同。他取出铜钥匙。'
  const raw_text = early + later
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'mystery', project_id: 'canvas-project', title: '遮挡', index: 0, raw_text })
  await send(path + query, { revision: 0, stage: 'configure', name: '遮挡与揭示',
    source_version: createHash('sha256').update(raw_text).digest('hex'),
    scenes: [{ id: 'a', title: '遮挡', span: { start: 0, end: early.length } },
      { id: 'b', title: '揭示', span: { start: early.length, end: raw_text.length } }] }, 'PUT')
  const add = async (scene_id, name, story) => {
    const prior = await read()
    const saved = await send(path + '/context' + query, { revision: prior.revision, scope: 'object',
      scene_id, object_action: 'add', object_id: 'member', object_kind: 'character', object_name: name,
      object_description: story ? '摘下面具' : '全程蒙面', expected_impact: prior.object_impact,
      ...(story ? { appearance_id: story.appearance_id } : { appearance_name: '阿同', appearance_description: '脸颊有痣，腰挂铜钥匙' }),
      story_ids: story ? { member: story.id } : {}, choices: { member: story ? 'object-browser-character' : null },
      expected_images: story ? { member: 'object-browser-image' } : {},
    }, 'PUT')
    return saved.contexts[scene_id].objects.at(-1)
  }
  const masked = await add('a', '神秘人')
  await add('b', '阿同', masked)
  await send(controls, { storyboard_release: 100, storyboard_recheck_release: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('遮挡与揭示').click()
  await button('生成分镜（2 场）').click()
  await button('创建画布').waitFor()
  const designs = (await send(controls)).group_designs
  assert.equal(designs.length, 2)
  const first = designs.find(item => item.script_text === early)
  assert.equal(first.objects[0].name, '神秘人')
  assert.equal(first.objects[0].description, '全程蒙面')
  assert.doesNotMatch(JSON.stringify(first), /阿同|脸颊有痣|铜钥匙/)
  const second = designs.find(item => item.script_text === later)
  assert.equal(second.objects[0].appearance_name, '阿同')
  assert.equal(second.related_scenes.length, 1)
  assert.equal(second.related_scenes[0].text, early)
  assert.deepEqual(second.related_scenes[0].objects, [{ name: '神秘人', description: '全程蒙面', story_id: masked.id }])
  assert.deepEqual(first.prepared_reference_ids, [])
  assert.equal(second.prepared_reference_ids.length, 1)
  const prompt = (await send(controls)).note_prompts.find(item => item.script_text === early)
  assert.ok(prompt)
  assert.deepEqual(prompt.references, [])
  assert.doesNotMatch(JSON.stringify(prompt), /阿同|脸颊有痣|铜钥匙/)
  await page.getByRole('navigation', { name: '场次进度' }).getByRole('button').filter({ hasText: '遮挡' }).click()
  const redo = async fields => {
    await send(controls, { group_shots: { [early]: [
      { id: 'masked', excerpt: early, object_ids: [masked.id], estimated_seconds: 5, ...fields },
    ] } })
    await button('重做本场').click()
    await button('确认重做本场').click()
  }
  // 受控提供方为固定机位返回错误的「后门的阿同等待」，不能写入前场。
  await redo({ narrative_role: { state: 'proposal', text: '固定机位' } })
  await button('沿用原候选').waitFor()
  assert.match((await read()).runs.find(run => run.scene_id === 'a').error, /提前揭示/)
  await button('沿用原候选').click()
  await redo({ beat: { state: 'proposal', text: '阿同抬头，镜头越过面具展示脸颊有痣。' } })
  await page.getByText(/镜头提前揭示后场称呼/).waitFor()
  assert.equal(await button('创建画布').count(), 0)
  assert.equal((await send(controls)).note_prompts.length, 3)
} finally {
  await cleanup()
}
