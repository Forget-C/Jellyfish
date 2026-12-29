// S12b C-02，使用 file_media_access.py 的隔离环境和实际 Worker。
import assert from 'node:assert/strict'
import { writeFile, rename } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, request } from 'playwright'
import { appearanceSelection } from './appearance-selection.mjs'
import { createImageProvider } from './fileGeneration.helpers.mjs'

const { S12A_FRONT: web, S12A_API: api, SYNTH_GRANTS: grants } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(api, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/t\d{2}\.\w+\/grants\.json$/)
const studio = api + '/api/v1/studio'
const client = await request.newContext({ baseURL: api })
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(15000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, api)
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const send = url => client.get(url).then(data)
const button = name => page.getByRole('button', { name, exact: true })
let provider
try {
  provider = await createImageProvider(client)
  provider.images.splice(1) // 每个候选任务只请求一张合成图。
  await data(await client.put('/api/v1/llm/model-settings', { data: { default_image_model_id: provider.id } }))
  const id = crypto.randomUUID()
  await data(await client.post(studio + '/projects', { data: { id, name: '潮汐', style: '真人都市' } }))
  const entry = web + '/projects/' + id + '?tab=actors'
  await page.goto(entry)
  const open = async () => {
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
  }
  await open()
  const { submit, status } = appearanceSelection({ page, api, studio, send, button })
  const [photo] = await submit('短发青年', ['正面'])
  await status(photo.task).getByRole('button', { name: '放到左侧' }).click()
  const file = studio + '/files/' + photo.file
  const detail = await send(file)
  assert.deepEqual(detail.asset_locations, [])
  assert.equal(detail.usage_status, 'in_use')
  assert.equal(detail.usage_count, 1)
  assert.deepEqual(detail.task_locations, [{ role: 'output', task_id: photo.task, state: 'recoverable' }])
  await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [id]: 'read' } } }))
  await rename(grants + '.new', grants)
  const privateCandidate = async count => {
    const reader = await data(await client.get(file, { headers: { 'X-Synth-User': 'reader' } }))
    assert.deepEqual(reader.task_locations, [])
    assert.equal(reader.visible_usage_count, count)
    assert.equal(reader.usage_count, null)
    assert.ok(!JSON.stringify(reader).includes(photo.task))
  }
  await privateCandidate(0)
  const query = '?project_id=' + id
  const reject = async url => assert.equal((await client.delete(url + query)).status(), 409)
  await reject(file)
  const files = studio + '/files'
  for (const filter of ['in_use', 'history', 'unused']) {
    const { items } = await send(files + query + '&usage_status=' + filter)
    assert.equal(items.some(item => item.id === photo.file), filter === 'in_use')
  }
  await button('移出对比').click()
  await status(photo.task).getByRole('button', { name: '选用这张图片' }).click()
  const name = page.getByRole('textbox', { name: '演员姓名' })
  await name.fill('江涛')
  await page.getByText('已暂存到本浏览器，清除数据或换设备后无法恢复。').waitFor()
  await page.reload()
  await open()
  await button('恢复本机草稿').click()
  await button('核对建档').click()
  assert.equal(await name.inputValue(), '江涛')
  assert.deepEqual((await send(file)).asset_locations, [])
  const saved = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
  await button('确认创建演员').click()
  const actor = await data(await saved)
  const adopted = await send(file)
  assert.equal(adopted.usage_count, 2)
  assert.deepEqual(adopted.asset_locations.map(row => [row.asset_id, row.view_angle]), [[actor.id, 'FRONT']])
  assert.deepEqual(adopted.task_locations, detail.task_locations)
  await reject(file)
  await privateCandidate(1)
  await page.goto(entry + '&candidateTask=' + photo.task)
  await status(photo.task).getByRole('button', { name: '另行采用' }).waitFor()
  const original = await client.get(file + '/download')
  assert.deepEqual(await original.body(), provider.images[0])
  await page.goto(web + '/projects/' + id + '?tab=files')
  await page.locator('[data-file-id="' + photo.file + '"]').getByRole('button', { name: '预览' + detail.name }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('可恢复候选 · #' + photo.task).waitFor()
  await dialog.getByText('使用中 · 2 处').waitFor()
  assert.equal(provider.calls.length, 1)
  // 复用同一张合成图的独立上传。归档前保护输入，成功后只留下追溯，坏图则保留未核清的输入。
  for (const invalid of [false, true]) {
    const reference = await data(await client.post(files + '/upload', { multipart: {
      project_id: id, file: { name: 'reference.png', mimeType: 'image/png', buffer: await original.body() },
    } }))
    const url = files + '/' + reference.id
    if (invalid) provider.images[0] = Buffer.from('synthetic-invalid-image')
    const release = provider.holdRequests()
    const endpoint = studio + '/generation-tasks/projects/' + id + '/appearance-candidates'
    const trial = await data(await client.post(endpoint, { data: {
      appearance: '短发', references: [{ file_id: reference.id, purpose: 'appearance' }],
    } }))
    const result = api + '/api/v1/film/tasks/' + trial.task_id + '/result'
    const expected = invalid ? 3 : 2
    try {
      for (let i = 0; i < 150 && provider.calls.length < expected; i++) await sleep(100)
      assert.equal(provider.calls.length, expected)
      assert.equal((await send(url)).usage_status, 'in_use')
      await reject(url)
    } finally {
      release()
    }
    let done = await send(result)
    for (let i = 0; i < 150 && done.status === 'running'; i++) {
      await sleep(100)
      done = await send(result)
    }
    const after = await send(url)
    process.stdout.write(JSON.stringify({ id, actor: actor.id, calls: provider.calls.length, trial: trial.task_id,
      source: reference.id, status: done.status, error: done.error_code, tasks: after.task_locations }) + '\n')
    assert.equal(done.status, invalid ? 'failed' : 'succeeded')
    assert.equal(after.usage_status, invalid ? 'in_use' : 'history')
    assert.deepEqual(after.task_locations, [{ task_id: trial.task_id, role: 'input', state: invalid ? 'recoverable' : 'history' }])
    await reject(url)
    await page.reload()
    await page.locator('[data-file-id="' + reference.id + '"]').getByRole('button', { name: '预览' + reference.name }).click()
    await dialog.getByText((invalid ? '候选恢复所需输入' : '历史记录') + ' · #' + trial.task_id).waitFor()
    assert.deepEqual(await (await client.get(url + '/download')).body(), await original.body())
    assert.equal(provider.calls.length, expected)
  }
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
