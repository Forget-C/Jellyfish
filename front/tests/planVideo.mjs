import assert from 'node:assert/strict'

export async function verifyPlanVideo({ page, listUrl, api, plans, send, before, button }) {
  const settings = api + '/api/v1/llm/model-settings'
  const { default_text_model_id } = await send(settings)
  const model = 'story-video-model'
  await send(settings, { default_text_model_id, default_video_model_id: model }, 'PUT')
  const controls = api + '/test/runtime-controls'
  const initial = await send(controls)
  const [first, second] = before.structured_script.scenes
  const click = name => button(page, name).click()
  const save = async action => {
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await click(action)
    const result = (await (await response).json()).data
    assert.deepEqual(await send(plans + '/' + result.id), result)
    return result
  }
  for (const action of [null, 'viduq2', '仅生成分镜设计']) {
    await page.goto(listUrl)
    await click('新建拍摄方案')
    if (action) {
      await click('选择规划模型')
      await click(action)
    }
    const result = await save('保存方案')
    const choice = action === '仅生成分镜设计' ? null : model
    assert.deepEqual(result.video_models, { [first.id]: choice, [second.id]: choice })
    if (action === '仅生成分镜设计') {
      await page.getByLabel('规划场次').selectOption(second.id)
      await click('选择规划模型')
      const changed = await save('viduq2')
      assert.deepEqual(changed.video_models, { [first.id]: null, [second.id]: model })
      await page.route('**/models/story-video-model/capability*', route => route.abort())
      await page.getByLabel("规划场次").selectOption(first.id)
      await page.getByLabel("规划场次").selectOption(second.id)
      await page.getByText('能力读取失败，已保留选择', { exact: true }).waitFor()
      assert.deepEqual(await send(plans + '/' + result.id), changed)
    }
  }
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], initial[key])
}
