import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-voice-', port: 5556, apiPort: 9556,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const excerpt = '甲组。调试连接断开，阿旧仍通过便携终端说：“本地运行中。”提示音、广播和风声交织。处置队到达，老李开门，穿红衣的侦查组爬墙，其余队员原地待命。'
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(studio + '/chapters', { id: 'voice', project_id: 'canvas-project', title: '终端', index: 0, raw_text: excerpt })
  await send(controls, {
    sample_division: { scenes: [{ title: '终端', purpose: '联络', excerpt }] },
    organization_sources: { [excerpt]: [
      { kind: 'character', name: '阿旧', excerpt: '阿旧仍通过便携终端说', voice_device: '便携终端', description: '断开调试连接后仍在本地运行' },
      { kind: 'prop', name: '便携终端', excerpt: '便携终端' },
      { kind: 'character', name: '处置队', excerpt: '处置队到达', description: '其余队员原地待命' },
      { kind: 'character', name: '老李', excerpt: '老李开门', member_of: '处置队', description: '开门' },
      { kind: 'character', name: '侦查组', excerpt: '穿红衣的侦查组爬墙', member_of: '处置队', description: '穿红衣爬墙' },
    ] },
  })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await button('智能划分').click()
  await button('放弃候选').waitFor()
  await button('确认划分').click()
  await button('提取对象').click()
  const path = studio + '/chapters/voice/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const id = (await read()).scenes[0].id
  const options = path + '/objects' + query + '&scene_id=' + id
  await button('重新提取').or(button('重试提取 · 终端')).first().waitFor()
  const result = await send(options)
  assert.equal(result.status, 'succeeded', result.error)
  const objects = result.candidates
  const voice = objects.find(item => item.name === '阿旧')
  assert.match(voice.description, /语音角色.*便携终端/)
  assert.match(voice.description, /仍在本地运行/)
  await send(controls, { organization_sources: { [excerpt]: [
    { kind: 'character', name: '阿旧', excerpt: '阿旧仍通过便携终端说', voice_device: '未出现的扩音器' },
  ] } })
  await button('重新提取').click()
  await button('重试提取 · 终端').waitFor()
  const failed = await send(options)
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /唯一定位/)
  assert.deepEqual(failed.candidates, objects)
  const draft = await read()
  await send(path + '/context' + query, { revision: draft.revision, scene_id: id, model_id: 'story-video-model',
    object_action: 'adopt', object_task: result.task_id, choices: Object.fromEntries(objects.map(item => [item.id, null])) }, 'PUT')
  await page.reload()
  await button('生成本场分镜').waitFor()
  const confirmed = (await read()).contexts[id].objects
  assert.equal(confirmed.find(item => item.id === voice.id).description, voice.description)
  assert.deepEqual(confirmed.map(item => item.name).sort(), ['便携终端', '阿旧', '处置队', '老李', '侦查组'].sort())
  const descriptions = Object.fromEntries(confirmed.map(item => [item.name, item.description]))
  assert.equal(descriptions.处置队, '其余队员原地待命')
  assert.match(descriptions.老李, /处置队.*开门/)
  assert.match(descriptions.侦查组, /处置队.*穿红衣爬墙/)
  const visible = confirmed.filter(item => item.id !== voice.id).map(item => item.id)
  await send(controls, { sample_division: null, storyboard_release: 100, storyboard_recheck_release: true,
    group_shots: { [excerpt]: [{ id: 'call', excerpt, object_ids: visible, estimated_seconds: 5 }] } })
  await button('生成本场分镜').click()
  await button('创建画布').waitFor()
  const { group_designs, media_calls } = await send(controls)
  assert.equal(group_designs[0].objects.find(item => item.id === voice.id).description, voice.description)
  assert.deepEqual(media_calls, [])
} finally {
  await cleanup()
}
