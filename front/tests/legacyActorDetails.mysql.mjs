import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t03-', port: 28103, apiPort: 29103, env: { CANVAS_TEST_LEGACY_ACTOR: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const actors = studio + '/entities/actor'
  const actor = actors + '/legacy-upload'
  await page.setContent('<body style="background:orange;font-size:40px">正面</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } })
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'orange.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const image = await send(actor + '/images', { file_id, view_angle: 'FRONT', is_primary: true })
  const render = studio + '/generation-prompts/assets/'
  const prompt = async () => (await send(render + 'actor/legacy-upload/slots/' + image.id + '/render',
    { visual_style: '动漫', style: '国漫' })).execution_prompt
  assert.doesNotMatch(await prompt(), /旧档蓝痣|四十七岁/)
  const draft = async () => (await send(render + 'draft/render', {
    asset_type: 'actor', view_angle: 'FRONT', resource: { id: 'legacy-upload', name: '上传旧档' },
    visual_style: '动漫', style: '国漫',
  })).execution_prompt
  assert.doesNotMatch(await draft(), /旧档蓝痣|四十七岁/)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const reopen = async name => {
    await page.goto(origin + '/assets?tab=actor')
    await page.getByRole('link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  await reopen('上传旧档')
  await button('查看多角度图片').waitFor()
  assert.equal(await field('补充信息').inputValue(), '旧档蓝痣')
  assert.ok(await field('补充信息').isDisabled())
  const pending = page.getByText('外貌资料尚未生效，确认并保存后才会用于生成。', { exact: true })
  await pending.waitFor({ timeout: 2500 })
} finally { await cleanup() }
