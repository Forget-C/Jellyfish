// 样本 D。入口风格和临时建议仅用于本次明确的生成。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t10-', port: 28310, apiPort: 29310,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', visual_style: '动漫', style: '动漫3D' })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const open = async (library = false) => {
    await page.goto(origin + (library ? '/assets?tab=actor' : '/projects/' + project.id + '?tab=actors'))
    await button(library ? '新建演员' : '新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
    await page.getByRole('dialog', { name: '智能创建', exact: true })
      .getByText(library ? /资产库.*候选.*1 张辨识图/ : /潮汐.*候选.*1 张辨识图/).waitFor()
    await field('外貌模板').waitFor({ timeout: 4000 })
  }
  const prompts = []
  const submit = async (appearance, prompt) => {
    await page.getByText(/gpt-image-1.*目标比例 1:1.*1 次请求，每次一张/).waitFor()
    assert.equal(await field('最终提示词').inputValue(), prompt)
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
      button('生成候选').click({ timeout: 5000 }),
    ])
    assert.equal(response.status(), 201, await response.text())
    const { data: { task_id } } = await response.json()
    await page.getByText('已归档，待采用', { exact: true }).waitFor()
    const url = api + '/api/v1/film/tasks/' + task_id + '/result'
    const result = await send(url)
    assert.equal(result.status, 'succeeded')
    const { model_name, target_ratio, count, references } = result.metadata.appearance_candidate
    assert.deepEqual([model_name, target_ratio, count, references], ['gpt-image-1', '1:1', 1, []])
    assert.equal(result.outputs.length, 1)
    assert.equal(result.metadata.appearance_candidate.appearance, appearance)
    assert.equal(result.metadata.appearance_candidate.execution_prompt, prompt)
    assert.equal(await field('最终提示词').inputValue(), prompt)
    const file = result.outputs[0].file_id
    assert.equal((await send(studio + '/files/' + file)).usage_status, 'history')
    prompts.push(prompt)
    const { calls, media_calls } = await send(controls)
    assert.deepEqual(calls, [])
    assert.deepEqual(media_calls, prompts.map(prompt => ({
      path: '/v1/images/generations', body: { model: 'gpt-image-1', prompt, n: 1, response_format: 'url' },
    })))
    recordEvidence({ task_id, file, prompt })
    return url
  }
  const template = await send(studio + '/prompts', { category: 'actor_image', name: '保留演员模板', content: '原演员档案照模板' })
  const entities = studio + '/entities/'
  const actor = await send(entities + 'actor', {
    id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发', facial_features: '鼻梁有痣',
  })
  const role = await send(entities + 'character', {
    id: crypto.randomUUID(), project_id: project.id, default_actor_id: actor.id, name: '青年林渡',
    description: '外貌：清瘦。表现：银发。保密身份：船长。', visual_style: '现实', style: '真人古装',
  })
  const records = [studio + '/projects/' + project.id, entities + 'actor/' + actor.id,
    entities + 'character/' + role.id, studio + '/prompts/' + template.id]
  const before = await Promise.all(records.map(url => send(url)))
  await open()
  assert.equal(await field('建议风格').inputValue(), '动漫 · 动漫3D')
  assert.equal(await field('外貌模板').inputValue(), '清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。')
  await field('外貌要求').fill('短发')
  await field('本次建议').fill('试试银发')
  await field('外貌模板').fill('清晰半身像，淡妆')
  const first = await submit('短发', '短发\n风格：动漫 · 动漫3D\n清晰半身像，淡妆\n本次建议：试试银发')
  await button('继续调整').click()
  assert.equal(await field('本次建议').inputValue(), '')
  assert.equal(await field('外貌模板').inputValue(), '清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。')
  await submit('短发', '短发\n风格：动漫 · 动漫3D\n清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。')
  assert.equal((await send(first)).metadata.appearance_candidate.execution_prompt, prompts[0])
  await open(true)
  assert.equal(await field('建议风格').inputValue(), '现实 · 真人都市')
  await field('外貌要求').fill('方脸')
  await submit('方脸', '方脸\n风格：现实 · 真人都市\n清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。')
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('青年林渡').click()
  await button('默认演员 · 江涛').click()
  await button('智能创建演员').click()
  await page.getByText(/潮汐.*候选.*1 张辨识图/).waitFor()
  assert.equal(await field('外貌要求').inputValue(), '清瘦')
  assert.equal(await field('建议风格').inputValue(), '现实 · 真人古装')
  await button('项目风格 · 动漫 · 动漫3D').click()
  assert.equal(await field('建议风格').inputValue(), '动漫 · 动漫3D')
  await button('角色风格 · 现实 · 真人古装').click()
  await button('取用演员特征').click()
  assert.match(await field('演员基础特征').inputValue(), /黑发/)
  await field('演员基础特征').fill('鼻梁有痣')
  await field('角色表现要求').fill('银发')
  await field('本次建议').fill('水墨风，素颜')
  const original = await submit('清瘦', '清瘦\n演员基础特征：鼻梁有痣\n角色表现要求：银发\n风格：现实 · 真人古装\n清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。\n本次建议：水墨风，素颜')
  assert.deepEqual(await Promise.all(records.map(url => send(url))), before)
  await send(records[0], { style: '国漫' }, 'PATCH')
  await send(records[2], { description: '外貌：长发。', expected_settings: { description: role.description } }, 'PATCH')
  assert.equal((await send(first)).metadata.appearance_candidate.execution_prompt, prompts[0])
  assert.equal((await send(original)).metadata.appearance_candidate.execution_prompt, prompts[3])
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  for (const [key, limit] of Object.entries({ style: 200, actor_features: 8000, performance: 8000, portrait_template: 1000, suggestion: 1000 })) {
    const response = await page.request.post(endpoint, { data: { appearance: '短发', [key]: '字'.repeat(limit + 1) } })
    assert.equal(response.status(), 422)
  }
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(c => c.body.prompt), prompts)
  recordEvidence({ project: project.id, role: role.id, actor: actor.id, template: template.id, calls })
} finally {
  await cleanup()
}
