// 样本 D。核对实际参考用途、次序、字节及失效处理。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t12-', port: 28312, apiPort: 29312,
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
  const upload = async (color, project_id = project.id) => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      file: { name: color + '.png', mimeType: 'image/png', buffer }, project_id,
    } })
    const { data } = await response.json()
    assert.ok(data?.id, await response.text())
    return { id: data.id, buffer }
  }
  const red = await upload('red'), blue = await upload('blue'), green = await upload('green')
  const files = [red, blue, green].map(file => studio + '/files/' + file.id)
  const initial = await Promise.all(files.map(path => send(path)))
  await open()
  await field('外貌要求').fill('方脸')
  await button('添加参考图').click({ timeout: 4000 })
  const pick = file => page.locator('.file-library-image-picker button:has(img[src*="' + file.id + '"])').click({ timeout: 4000 })
  await pick(red)
  await pick(blue)
  await pick(green)
  await button('移除参考图 3').click()
  await button('上移参考图 2').click()
  await page.getByRole('combobox', { name: '参考图 1 用途' }).click()
  await page.locator('.ant-select-item-option').getByText('造型', { exact: true }).click()
  const prompt = '方脸\n风格：动漫 · 动漫3D\n清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。\n参考图 1：造型\n参考图 2：外貌'
  assert.equal(await field('最终提示词').inputValue(), prompt)
  await page.getByText(/gpt-image-1.*目标比例 1:1.*1 次请求，每次一张/).waitFor()
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.deepEqual(await Promise.all(files.map(path => send(path))), initial)
  const expected = [{ file_id: blue.id, purpose: 'look' }, { file_id: red.id, purpose: 'appearance' }]
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '别处', style: '真人都市' })
  const foreign = await upload('purple', other.id)
  const attempt = async (file_id, purpose, status) => {
    const response = await page.request.post(endpoint, { data: { appearance: '方脸', references: [{ file_id, purpose }] } })
    assert.equal(response.status(), status, await response.text())
  }
  await attempt('', 'role', 422)
  await attempt(blue.id, 'invalid', 422)
  await attempt(crypto.randomUUID().replaceAll('-', ''), 'costume_prop', 404)
  await attempt(foreign.id, 'other', 403)
  await send(controls, { subject: ['default', 'artist'], denied_projects: [project.id] })
  await attempt(blue.id, 'look', 403)
  await send(controls, { subject: ['default', 'admin'], unavailable_media_key: 'files/' + blue.id + '.png' })
  const submit = () => Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    button('生成候选').click(),
  ])
  const [failed] = await submit()
  assert.equal(failed.status(), 409, await failed.text())
  await page.getByText(/失效图片请重新选择/).waitFor({ timeout: 4000 })
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.equal(await field('最终提示词').inputValue(), prompt)
  await send(controls, { unavailable_media_key: null, pause_worker: true })
  const [response] = await submit()
  assert.equal(response.status(), 201, await response.text())
  const { data: { task_id } } = await response.json()
  // 同一批原件在任务和档案中的状态必须与项目文件筛选一致。
  const verify = async (id, status, count) => {
    const detail = await send(studio + '/files/' + id)
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.equal(detail.usage_status, status)
    assert.equal(detail.usage_count, count)
    const list = studio + '/files?project_id=' + project.id
    for (const filter of ['', 'in_use', 'history', 'unused']) {
      const { items } = await send(list + (filter ? '&usage_status=' + filter : ''))
      // 未使用筛选包含已核清的仅历史文件，行上仍标记为仅历史。
      const included = !filter || filter === status || (filter === 'unused' && status === 'history')
      assert.deepEqual(items.filter(row => row.id === id).map(row => row.usage_status),
        included ? [status] : [])
    }
    console.log(id, status, count)
    return detail
  }
  const queued = await verify(red.id, 'in_use', 1)
  assert.deepEqual(queued.task_locations, [{ task_id, role: 'input', state: 'queued' }])
  await send(controls, { pause_worker: false })
  await page.getByText('已归档，待采用', { exact: true }).waitFor({timeout: 15000})
  const url = api + '/api/v1/film/tasks/' + task_id + '/result'
  const key = response.request().headers()['idempotency-key']
  assert.ok(key)
  const reordered = await page.request.post(endpoint, {
    headers: { 'Idempotency-Key': key },
    data: { ...response.request().postDataJSON(), references: [...expected].reverse() },
  })
  assert.equal(reordered.status(), 409, await reordered.text())
  const result = await send(url)
  assert.equal(result.metadata.appearance_candidate.execution_prompt, prompt)
  assert.deepEqual(result.metadata.appearance_candidate.references, expected)
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  const [{ path, body }] = media_calls
  assert.equal(path, '/v1/images/edits')
  const { model_name, target_ratio, count } = result.metadata.appearance_candidate
  assert.deepEqual([model_name, target_ratio, count], ['gpt-image-1', '1:1', 1])
  assert.deepEqual(body, {
    model: 'gpt-image-1', n: 1, prompt,
    images: [blue, red].map(file => ({ image_url: 'data:image/png;base64,' + file.buffer.toString('base64') })),
  })
  await button('继续调整').click()
  await button('添加参考图').click()
  await pick(green)
  assert.deepEqual((await send(url)).metadata.appearance_candidate.references, expected)
  assert.deepEqual(await send(files[2]), initial[2])
  for (const path of files.slice(0, 2)) {
    const file = await send(path)
    assert.deepEqual(file.asset_locations, [])
    assert.equal((await page.request.delete(path)).status(), 409)
  }
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  await page.getByRole('row').filter({ hasText: '外貌候选' }).getByRole('button', { name: '查看结果' }).click()
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText(prompt, { exact: true }).waitFor()
  for (const [index, file] of [blue, red].entries()) {
    const image = dialog.getByRole('img', { name: '参考图 ' + (index + 1), exact: true })
    await image.waitFor()
    assert.ok((await image.getAttribute('src')).includes(file.id))
  }
  assert.deepEqual((await send(controls)).media_calls, media_calls)
  assert.deepEqual((await send(controls)).calls, [])
  const output = result.outputs[0].file_id
  const ended = await verify(red.id, 'history', 0)
  assert.deepEqual(ended.task_locations, [{ task_id, role: 'input', state: 'history' }])
  assert.deepEqual(await (await page.request.get(files[0] + '/download')).body(), red.buffer)
  const archived = await verify(output, 'in_use', 1)
  assert.deepEqual(archived.task_locations, [{ task_id, role: 'output', state: 'recoverable' }])
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛' })
  const images = actors + '/' + actor.id + '/images'
  const entry = origin + '/projects/' + project.id + '?tab=actors'
  const reopen = async () => {
    await page.goto(entry)
    await button('江涛').click()
    await button('从已有文件选择').waitFor()
  }
  const append = async (file, cancel = false) => {
    await button('从已有文件选择').click()
    await button('选择 ' + file.name).click()
    const modal = page.getByRole('dialog').filter({ hasText: '图片可能保留角色造型' })
    await modal.getByText('文件已归档，待确认加入演员档案').waitFor()
    if (cancel) {
      await modal.getByRole('button', { name: /取.*消/ }).click()
      return
    }
    const saved = page.waitForResponse(r => r.url().endsWith('/actor/' + actor.id + '/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await saved
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  await reopen()
  await append(archived, true)
  assert.deepEqual(await send(studio + '/files/' + output), archived)
  const first = await append(archived)
  await reopen()
  const extra = await append(initial[2])
  const used = await verify(green.id, 'in_use', 1)
  assert.equal(used.asset_locations[0].image_id, extra.id)
  const member = images + '/' + extra.id
  const { review } = await send(member + '/removal')
  const removed = await page.request.delete(member + '?review=' + review)
  assert.equal(removed.status(), 200, await removed.text())
  await reopen()
  const unused = await verify(green.id, 'unused', 0)
  assert.deepEqual(unused.asset_locations, [])
  assert.deepEqual(await (await page.request.get(files[2] + '/download')).body(), green.buffer)
  const adopted = await verify(output, 'in_use', 2)
  assert.deepEqual(adopted.task_locations, archived.task_locations)
  assert.equal(adopted.asset_locations[0].image_id, first.id)
  assert.deepEqual((await send(images)).items.filter(row => row.file_id).map(row => row.file_id), [output])
  assert.deepEqual((await send(api + '/api/v1/film/tasks?project_id=' + project.id)).items.map(row => row.task_id), [task_id])
  assert.deepEqual((await send(controls)).media_calls, media_calls)
  assert.deepEqual((await send(controls)).calls, [])
  recordEvidence({ project: project.id, task_id, output: result.outputs[0].file_id, expected, prompt, path, count: media_calls.length })
} finally {
  await cleanup()
}
