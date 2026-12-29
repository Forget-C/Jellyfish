// 在 file_media_access.py 所述的空库和桶上从仓库根运行。仅故障注入使用测试装配。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'
import { createImageProvider } from './fileGeneration.helpers.mjs'

const { S12A_API: baseURL, S12A_FRONT: web, SYNTH_GRANTS: grants } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/t\d{2}\.\w+\/grants\.json$/)
const client = await request.newContext({ baseURL })
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN', baseURL })
page.setDefaultTimeout(12000)
const studio = '/api/v1/studio'
const files = studio + '/files'
const project = 's12b-' + randomUUID().replaceAll('-', '').slice(0, 16)
const chapter = project + '-chapter'
const query = '?project_id=' + project
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
const detail = file => files + '/' + file.id
let provider
try {
  provider = await createImageProvider(client)
  const buffer = provider.images[0]
  const upload = (name, fields) => client.post(files + '/upload', { multipart: {
    ...fields, file: { name: project + name + '.png', mimeType: 'image/png', buffer },
  } }).then(data)
  await post(studio + '/projects', { id: project, name: project, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: project, index: 1, title: chapter, raw_text: '开场。' })
  const canvas = await post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
  const target = studio + '/generation-canvases/' + canvas.id + query
  const used = await upload('-used', { project_id: project })
  const idle = await upload('-idle', { project_id: project })
  const other = await upload('-other')
  console.log(project, canvas.id, idle.id, used.id, other.id)
  await data(await client.put(target, { data: {
    request_id: randomUUID(), expected_revision: canvas.revision, document: {
      ...canvas.document, cards: [...canvas.document.cards, { id: 'photo', type: 'content.image', file_id: used.id }],
    },
  } }))
  const baseline = await get(target)
  const unused = async () => (await get(files + '?q=' + project + '&usage_status=unused')).items.map(row => row.id).sort()
  assert.deepEqual(await unused(), [idle.id, other.id].sort())
  const fault = mode => execFileSync('.venv/bin/python', [
    '-m', 'tests.support.file_canvas_fault', project, canvas.id, chapter, mode,
  ], { cwd: 'backend' })
  const legacy = await upload('-old', { project_id: project, usage_kind: 'canvas_content', source_ref: canvas.id + ':missing' })
  const conflict = await upload('-wrong', { project_id: project, usage_kind: 'canvas_content', source_ref: canvas.id + ':photo' })
  const preview = async (file, text) => {
    await page.getByRole('button', { name: '预览' + file.name, exact: true }).click()
    const modal = page.getByRole('dialog')
    await modal.getByText(text, { exact: true }).first().waitFor()
    if (text === '使用情况未核清') await modal.getByText('暂不可删除文件').waitFor()
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
  }
  const protectedFile = async file => {
    const path = detail(file)
    const view = await get(path)
    assert.equal(view.usage_count, null)
    assert.equal(view.usage_status, 'unknown')
    assert.equal(view.can_request_deletion, false)
    assert.equal(view.deletion_project_id, null)
    assert.deepEqual(Object.keys(view.projects), [project])
    for (const suffix of ['', query, '/projects/' + project + '?request_id=' + randomUUID()]) {
      assert.equal((await client.delete(path + suffix)).status(), 409, suffix)
    }
    assert.deepEqual(await data(await page.request.get(path)), view)
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
    await preview(file, '使用情况未核清')
    return view
  }
  await page.goto(web + '/files')
  const old = await protectedFile(legacy)
  const wrong = await protectedFile(conflict)
  for (const mode of ['missing', 'unreadable']) {
    fault(mode)
    assert.deepEqual(await unused(), [other.id])
    await page.reload()
    for (const file of [idle, used]) await protectedFile(file)
    await preview(other, '未使用 · 0 处')
    assert.equal((await get(detail(other))).can_request_deletion, true)
    await data(await client.patch(detail(other), { data: { tags: [mode] } }))
    assert.deepEqual((await get(detail(other))).tags, [mode])
    fault('restore')
    assert.deepEqual(await get(target), baseline)
    assert.deepEqual(await unused(), [idle.id, other.id].sort())
    assert.deepEqual(await get(detail(legacy)), old)
    assert.deepEqual(await get(detail(conflict)), wrong)
    assert.equal((await get(detail(idle))).deletion_project_id, project)
    const active = await get(detail(used))
    assert.equal(active.usage_count, 1)
    assert.deepEqual(active.canvas_locations.map(row => row.card_id), ['photo'])
    await page.reload()
    await preview(idle, '未使用 · 0 处')
    await preview(used, '使用中 · 1 处')
    console.log(mode, 'restored')
  }
  assert.equal(provider.calls.length, 0)
} finally {
  provider?.close()
  await client.dispose()
  await browser.close()
}
