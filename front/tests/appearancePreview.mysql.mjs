// 样本 D。四个入口主动辅助后手选图，逐次比对确认内容、公开结果与本地提供方 HTTP 请求。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t15-', port: 28315, apiPort: 29315,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', PORTRAIT_TEXT_HTTP: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '风帆', style: '真人都市' })
  const actor = await send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '外貌：短发。身份：卧底。',
  })
  const entry = origin + '/projects/' + project.id
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const open = async scope => {
    await page.goto(scope === '库' ? origin + '/assets?tab=actor' : entry + '?tab=' + (scope === '角色' ? 'roles' : 'actors'))
    if (scope === '角色') {
      await button('林渡').click()
      await button('默认演员 · 未选角').click()
      await button('智能创建演员').click()
    } else if (scope === '演员') {
      await button('江涛').first().click()
      await button('试验外貌').click()
    } else {
      await button(scope === '库' ? '新建演员' : '新建').first().click()
      await page.getByRole('button', { name: /^智能创建/ }).click()
    }
    await page.getByText(scope === '库' ? /资产库.*候选.*1 张辨识图/ : /风帆.*候选.*1 张辨识图/).waitFor()
    await page.getByText(/gpt-image-1.*目标比例 1:1.*1 次请求，每次一张/).waitFor({ timeout: 6000 })
  }
  const submit = async (label, path) => {
    const receipt = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST')
    await button(label).click()
    const response = await receipt
    assert.equal(response.status(), 201, await response.text())
    return (await response.json()).data.task_id
  }
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const texts = [], media = []
  const checkReceived = async () => {
    const { calls, media_calls } = await send(controls)
    assert.deepEqual(calls.map(call => call.messages[1].content), texts)
    assert.deepEqual(media_calls, media)
  }
  await open('项目')
  await field('外貌要求').fill('取消本次试验')
  await button('返回').click()
  await button('放弃修改').click()
  await checkReceived()
  for (const [scope, color] of [['项目', 'blue'], ['库', 'red'], ['角色', 'green'], ['演员', 'purple']]) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      file: { name: 'portrait.png', mimeType: 'image/png', buffer }, ...scope === '库' ? {} : { project_id: project.id },
    } })
    const file = (await upload.json()).data.id
    await open(scope)
    const text = '清瘦，短发，' + color
    await field('外貌要求').fill(text)
    const textId = await submit('优化提示词', '/appearance-assistance')
    await field('文字建议').waitFor({ timeout: 15000 })
    assert.equal((await result(textId)).status, 'succeeded')
    texts.push(text)
    await checkReceived()
    await button('使用建议').click()
    await field('本次建议').fill('素颜')
    await button('添加参考图').click()
    await page.locator('.file-library-image-picker button:has(img[src*="' + file + '"])').click({ timeout: 6000 })
    await button('收起图片列表').click()
    const image = page.getByRole('img', { name: '参考图 1', exact: true })
    const src = await image.getAttribute('src')
    assert.ok(src.includes(file))
    assert.deepEqual(await (await page.request.get(new URL(src, origin).href)).body(), buffer)
    const prompt = defaultPrompt('清瘦，利落短发') + '\n本次建议：素颜\n参考图 1：外貌'
    assert.equal(await field('最终提示词').inputValue(), prompt)
    await checkReceived()
    const id = await submit('生成候选', '/appearance-candidates')
    const row = page.locator('div[role=status]').filter({ hasText: id })
    await row.getByText('已归档，待采用').waitFor({ timeout: 15000 })
    await row.getByText(/gpt-image-1.*目标比例 1:1/).waitFor({ timeout: 4000 })
    const item = await result(id)
    const basis = item.metadata.appearance_candidate
    assert.equal(basis.project_id, scope === '库' ? null : project.id)
    assert.equal(basis.source_character_id, scope === '角色' ? role.id : null)
    assert.equal(basis.actor?.id, scope === '演员' ? actor.id : undefined)
    assert.deepEqual(basis.references, [{ file_id: file, purpose: 'appearance' }])
    assert.equal(basis.execution_prompt, prompt)
    assert.deepEqual([basis.model_name, basis.target_ratio, basis.count], ['gpt-image-1', '1:1', 1])
    assert.equal(item.outputs.length, 1)
    assert.equal(item.outputs[0].ordinal, 0)
    const output = item.outputs[0].file_id
    assert.equal((await send(studio + '/files/' + output)).usage_status, 'history')
    media.push({ path: '/v1/images/edits', body: {
      model: 'gpt-image-1', prompt, n: 1, images: [{ image_url: 'data:image/png;base64,' + buffer.toString('base64') }],
    } })
    await checkReceived()
    recordEvidence({ scope, textId, id, file, sha256: createHash('sha256').update(buffer).digest('hex'), prompt, output })
  }
  await open('项目')
  await field('外貌要求').fill('方脸')
  const prompt = defaultPrompt('方脸')
  assert.equal(await field('最终提示词').inputValue(), prompt)
  await send(controls, { media_fail_next: true })
  const rejected = await submit('生成候选', '/appearance-candidates')
  await page.locator('div[role=status]').filter({ hasText: rejected }).getByRole('alert').waitFor({ timeout: 15000 })
  const failure = await result(rejected)
  assert.equal(failure.status, 'failed')
  assert.deepEqual(failure.outputs, [])
  assert.equal(failure.metadata.appearance_candidate.execution_prompt, prompt)
  media.push({ path: '/v1/images/generations', body: { model: 'gpt-image-1', prompt, n: 1, response_format: 'url' } })
  await checkReceived()
  recordEvidence({ project: project.id, actor: actor.id, role: role.id, rejected, texts, images: media.length })
} finally {
  await cleanup()
}
