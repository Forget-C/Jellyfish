// 样本 E、F。比较旧候选与当前批次，明确加入参考才发送原图。
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { appearanceSelection } from './appearance-selection.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t24-', port: 28324, apiPort: 29324,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const download = async id => {
    const response = await page.request.get(studio + '/files/' + id + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  const submit = async (status = 201) => {
    const request = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await button('生成候选').click()
    const response = await request
    assert.equal(response.status(), status, await response.text())
    if (status !== 201) return
    const { data } = await response.json()
    await page.getByRole('status').filter({ hasText: data.task_id }).getByText('已归档，待采用').waitFor({ timeout: 15000 })
    const task = await result(data.task_id)
    const file = task.outputs[0].file_id
    const bytes = await download(file)
    process.stdout.write(JSON.stringify({ project: project.id, ...data, file, width: bytes.readUInt32BE(16) }) + '\n')
    return { ...data, file, bytes, basis: task.metadata.appearance_candidate }
  }
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await field('外貌要求').fill('卷发')
  const first = await submit()
  await button('放到左侧').click()
  await button('继续调整').click()
  await field('外貌要求').fill('短发')
  const second = await submit()
  assert.notDeepEqual(first.bytes, second.bytes)
  assert.deepEqual(second.basis.references, [])
  await button('选用这张图片').click()
  await button('生成与选择').click()
  const old = page.getByRole('group', { name: '左侧', exact: true })
  const chooseEarlierReference = () => old.getByRole('button', { name: '用作参考', exact: true }).click({ timeout: 4000 })
  await chooseEarlierReference()
  assert.equal(await field('外貌要求').inputValue(), '短发')
  assert.ok((await page.getByRole('img', { name: '参考图 1' }).getAttribute('src')).includes(first.file))
  // 取消用图、切到第一批并从单图重新选取；已选建档的第二张不进入本次参考。
  await button('移除参考图 1').click()
  await button('生成与选择').click()
  await button('第 1 批 · 1 张').click()
  await page.getByRole('status').filter({ hasText: first.task_id }).getByRole('button', { name: '用作参考' }).click()
  await field('外貌要求').fill('短卷发')
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'coat.png', mimeType: 'image/png', buffer }, project_id: project.id,
  } })
  const costume = (await upload.json()).data.id
  await button('添加参考图').click()
  await page.locator('.file-library-image-picker button:has(img[src*="' + costume + '"])').click({ timeout: 4000 })
  await button('上移参考图 2').click()
  await page.getByRole('combobox', { name: '参考图 1 用途' }).click()
  await page.locator('.ant-select-item-option:visible').getByText('服装道具', { exact: true }).click()
  const prompt = defaultPrompt('短卷发') + '\n参考图 1：服装道具\n参考图 2：外貌'
  assert.equal(await field('最终提示词').inputValue(), prompt)
  const initial = ['卷发', '短发'].map(text => ({
    path: '/v1/images/generations', body: { model: 'gpt-image-1', prompt: defaultPrompt(text), n: 1, response_format: 'url' },
  }))
  assert.deepEqual((await send(controls)).media_calls, initial)
  const subject = ['default', 'admin']
  await send(controls, { subject, denied_projects: [project.id] })
  // 带防重标识时先核实项目创建资格，未获准时不会进入原分组读取。
  await submit(403)
  await page.getByText(/失效图片请重新选择/).waitFor({ timeout: 4000 })
  await send(controls, { subject, unavailable_media_key: 'generated/' + first.task_id + '/0' })
  await submit(409)
  await page.getByText(/失效图片请重新选择/).waitFor({ timeout: 4000 })
  await button('移除参考图 2').click()
  await send(controls, { unavailable_media_key: null })
  await button('生成与选择').click()
  await button('第 2 批 · 1 张').click()
  await page.getByText('任务编号 · ' + second.task_id).waitFor()
  await chooseEarlierReference()
  assert.equal(await field('最终提示词').inputValue(), prompt)
  assert.deepEqual((await send(controls)).media_calls, initial)
  const third = await submit()
  assert.equal(new Set([first, second, third].map(item => item.creation_id)).size, 1)
  assert.equal(new Set([first, second, third].map(item => item.task_id)).size, 3)
  assert.deepEqual(third.basis.references, [
    { file_id: costume, purpose: 'costume_prop' }, { file_id: first.file, purpose: 'appearance' },
  ])
  assert.equal(third.basis.execution_prompt, prompt)
  await button('核对建档').click()
  assert.ok((await page.getByRole('img', { name: '外貌候选', exact: true }).getAttribute('src')).includes(second.file))
  await button('生成与选择').click()
  await button('第 1 批 · 1 张').click()
  await button('第 3 批 · 1 张').click()
  await page.getByText('任务编号 · ' + third.task_id).waitFor()
  // 在同一次创建中增加角度，再回到左侧首图局改。第二张仍是唯一的建档选择。
  await button('外貌要求').click()
  assert.equal(await button('移除参考图 1').count(), 0)
  const { submit: angles, status } = appearanceSelection({ page, api, studio, send, button })
  const views = await angles('短卷发', ['正面', '侧面'])
  assert.equal(views.length, 2)
  const expected = ['正面', '侧面'].map(angle => defaultPrompt('短卷发') + '\n视角：' + angle)
  for (const [index, photo] of views.entries()) {
    const basis = (await result(photo.task)).metadata.appearance_candidate
    assert.equal(basis.creation_id, first.creation_id)
    assert.equal(basis.execution_prompt, expected[index])
    assert.deepEqual(basis.references, [])
  }
  await old.getByRole('button', { name: '局部修改', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '局部修改图片' })
  assert.ok((await dialog.getByRole('img', { name: '原图' }).getAttribute('src')).includes(first.file))
  const edit = '仅将发色改成银色'
  await field('修改要求').fill(edit)
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    dialog.getByRole('button', { name: '生成', exact: true }).click(),
  ])
  assert.equal(response.status(), 201, await response.text())
  const changed = (await response.json()).data.task_id
  await status(changed).getByText('已归档，待采用').waitFor({ timeout: 15000 })
  const edited = await result(changed)
  const basis = edited.metadata.appearance_candidate
  assert.equal(basis.creation_id, first.creation_id)
  assert.deepEqual(basis.edit_source, { task_id: first.task_id, ordinal: 0, file_id: first.file })
  assert.notDeepEqual(await download(edited.outputs[0].file_id), first.bytes)
  await button('核对建档').click()
  assert.ok((await page.getByRole('img', { name: '外貌候选', exact: true }).getAttribute('src')).includes(second.file))
  for (const task of [first, second, third]) {
    const saved = await result(task.task_id)
    assert.deepEqual(saved.metadata.appearance_candidate, task.basis)
    assert.equal(saved.outputs[0].file_id, task.file)
    assert.deepEqual(await download(task.file), task.bytes)
    assert.deepEqual((await send(studio + '/files/' + task.file)).asset_locations, [])
  }
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items, [])
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.slice(0, 3), [...initial, {
    path: '/v1/images/edits', body: {
      model: 'gpt-image-1', n: 1, prompt,
      images: [buffer, first.bytes].map(bytes => ({ image_url: 'data:image/png;base64,' + bytes.toString('base64') })),
    },
  }])
  assert.equal(media_calls.length, 6)
  // 两项并行，实收顺序不代表用户的角度顺序。
  assert.deepEqual(media_calls.slice(3, 5).sort((a, b) => a.body.prompt.localeCompare(b.body.prompt)),
    expected.sort((a, b) => a.localeCompare(b)).map(prompt => ({
      path: '/v1/images/generations', body: { model: 'gpt-image-1', n: 1, prompt, response_format: 'url' },
    })))
  assert.deepEqual(media_calls[5], { path: '/v1/images/edits', body: {
    model: 'gpt-image-1', n: 1, prompt: edit, images: [{ image_url: 'data:image/png;base64,' + first.bytes.toString('base64') }],
  } })
  process.stdout.write(JSON.stringify({ changed, file: edited.outputs[0].file_id, prompt, references: third.basis.references, media: media_calls.length, calls }) + '\n')
} finally {
  await cleanup()
}
