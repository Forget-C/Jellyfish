import assert from 'node:assert/strict'

export async function verifyPlanVideo({ page, listUrl, api, plans, send, before, button }) {
  const settings = api + '/api/v1/llm/model-settings'
  const { default_text_model_id } = await send(settings)
  const model = 'story-video-model'
  const controls = api + '/test/runtime-controls'
  const initial = await send(controls)
  const [first, second] = before.structured_script.scenes
  const click = name => button(page, name).click()
  const save = async action => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/')),
      action(),
    ])
    assert.ok(response.ok(), await response.text())
    const result = (await response.json()).data
    assert.deepEqual(await send(plans + '/' + result.id), result)
    return result
  }
  for (const action of [null, 'viduq2', '仅生成分镜设计']) {
    await send(settings, { default_text_model_id, default_video_model_id: action === 'viduq2' ? null : model }, 'PUT')
    await page.goto(listUrl)
    await click('新建拍摄方案')
    if (action) {
      await click('选择规划模型')
      await click(action)
    }
    const result = await save(() => page.getByRole('textbox', { name: '方案名称' }).fill('方案 · ' + (action || '系统默认')))
    const choice = action === '仅生成分镜设计' ? null : model
    assert.deepEqual(result.video_models, { [first.id]: choice, [second.id]: choice })
    if (action === '仅生成分镜设计') {
      await page.getByLabel('规划场次').selectOption(second.id)
      await click('选择规划模型')
      const changed = await save(() => page.getByRole('dialog', { name: '选择规划模型' })
        .getByRole('button', { name: 'viduq2', exact: true }).click())
      assert.deepEqual(changed.video_models, { [first.id]: null, [second.id]: model })
      await page.getByLabel('本次工作第 1 场').check()
      await page.getByLabel('本次工作第 2 场').check()
      await click('预览分镜范围与费用')
      const preview = page.getByRole('region', { name: '分镜范围预览' })
      assert.match(await preview.innerText(), /第 1 场 · 仅生成分镜设计/)
      assert.match(await preview.innerText(), /第 2 场 · story-video-model/)
      await click('返回画布列表')
      await click(result.name)
      await page.route('**/models/story-video-model/capability*', route => route.abort())
      await page.getByLabel('规划场次').selectOption(second.id)
      await page.getByText('能力读取失败，已保留选择', { exact: true }).waitFor()
      assert.deepEqual(await send(plans + '/' + result.id), changed)
    }
  }
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], initial[key])
}
