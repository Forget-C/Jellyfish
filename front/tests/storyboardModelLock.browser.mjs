import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-model-lock-', port: 5606, apiPort: 9606,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const scenes = Array.from({ length: 5 }, (_, i) =>
    `第${i + 1}场｜雨夜。镜${3*i+1} 雨落。镜${3*i+2} 旁白中浮现童年回忆。镜${3*i+3} 镜头推向窗外。${'屋外雨声渐弱。'.repeat(35)}`)
  const note = '场记衔接说明：雨伞始终留在门口。'
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'preview', project_id: 'canvas-project', title: '雨夜', index: 1, raw_text: [...scenes, note].join('\n') },
  })
  assert.ok(response.ok(), await response.text())
  const { send } = storyboardRequests(page)
  const controls = api + '/test/runtime-controls'
  const control = async data => assert.ok((await page.request.post(controls, { data })).ok())
  const calls = async () => (await page.request.get(controls)).json()
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await restoreDivision(page, studio, 'preview')
  const llm = api + '/api/v1/llm'
  const first = (await send(llm + '/model-settings')).default_text_model_id
  const second = await send(llm + '/models', {
    id: 'replacement-id', name: 'replacement-text', category: 'text', provider_id: 'canvas-runtime-provider',
  })
  const queue = async name => {
    await control({ pause_worker: true })
    const response = page.waitForResponse(r => r.url().includes('/analysis?') && r.request().method() === 'POST')
    await button(name).click()
    return (await (await response).json()).data.task_id
  }
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  await queue('智能划分')
  await send(llm + '/model-settings', { default_text_model_id: second.id }, 'PUT')
  await control({ pause_worker: false })
  await button('放弃候选').click()
  assert.deepEqual((await calls()).model_names, ['controlled-text', 'controlled-text'])
  await queue('智能划分')
  await control({ pause_worker: false })
  await button('放弃候选').click()
  assert.deepEqual((await calls()).model_names, ['controlled-text', 'controlled-text', 'replacement-text'])
  const id = await queue('智能划分')
  await send(llm + '/models/' + second.id, { capability_profile: { tool_results: false } }, 'PATCH')
  await control({ pause_worker: false })
  await button('重试划分').or(button('放弃候选')).waitFor()
  assert.deepEqual((await calls()).model_names, ['controlled-text', 'controlled-text', 'replacement-text'])
  assert.equal((await result(id)).error_code, 'chapter_model_changed')
  await send(llm + '/model-settings', { default_text_model_id: first }, 'PUT')
  await page.reload()
  await page.getByText(/工具结果回传.*已停止/).waitFor()
  await button('重试划分').click()
  await page.getByRole('dialog').getByText(/replacement-text.*controlled-text/).waitFor()
  await page.getByRole('dialog').getByRole('button', { name: /取\s*消/ }).click()
  assert.deepEqual((await calls()).model_names, ['controlled-text', 'controlled-text', 'replacement-text'])
  const retry = page.waitForResponse(r => r.url().includes('/analysis?') && r.request().method() === 'POST' && r.ok())
  await button('重试划分').click()
  await button('确认更换模型').click()
  await button('放弃候选').waitFor()
  const resumed = (await (await retry).json()).data.task_id
  assert.equal((await result(resumed)).retry_of_task_id, id)
  assert.equal((await result(id)).error_code, 'chapter_model_changed')
  assert.deepEqual((await calls()).model_names, ['controlled-text', 'controlled-text', 'replacement-text', 'controlled-text'])
  await button('放弃候选').click()
  const change = async (path, patch) => {
    const before = (await calls()).model_invocations
    const task = await queue('智能划分')
    await send(llm + path, patch, patch ? 'PATCH' : 'DELETE')
    await control({ pause_worker: false })
    await button('重试划分').waitFor()
    assert.equal((await result(task)).error_code, 'chapter_model_changed')
    assert.equal((await calls()).model_invocations, before)
  }
  const provider = '/providers/canvas-runtime-provider'
  const model = '/models/' + first
  await change(model, { name: 'renamed-text' })
  await send(llm + model, { name: 'controlled-text' }, 'PATCH')
  await button('重试划分').click()
  await button('放弃候选').click()
  await change(provider, { status: 'disabled' })
  await send(llm + provider, { status: 'active' }, 'PATCH')
  await button('重试划分').click()
  await button('放弃候选').click()
  await change(provider, { base_url: 'https://alternate.invalid/v1' })
  await send(llm + provider, { base_url: 'https://fixture.test/v1' }, 'PATCH')
  await button('重试划分').click()
  await button('放弃候选').click()
  // 在首次调用返回格式错误前修改地址，后续纠错不得触达任何提供方。
  const count = (await calls()).model_invocations
  await control({ hold_division: true, division_failure: 'invalid' })
  const active = await queue('智能划分')
  await control({ pause_worker: false })
  for (let i = 0; i < 100 && (await calls()).model_invocations === count; i++) await page.waitForTimeout(50)
  await send(llm + provider, { base_url: 'https://alternate.invalid/v1' }, 'PATCH')
  await control({ hold_division: false, division_failure: null })
  await button('重试划分').waitFor()
  const stopped = await result(active)
  assert.equal(stopped.error_code, 'chapter_model_changed')
  assert.equal(stopped.usage.stages.initial.requests, 1)
  assert.equal((await calls()).model_invocations, count + 1)
  await send(llm + provider, { base_url: 'https://fixture.test/v1' }, 'PATCH')
  await button('重试划分').click()
  await button('放弃候选').click()
  await change(model)
} finally {
  await cleanup()
}
