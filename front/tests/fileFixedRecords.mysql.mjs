// 依 backend/tests/support/file_media_access.py 启动独占临时库、桶、API 与实际 Worker，从仓库根运行。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { chromium, request } from 'playwright'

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
const chapter = project + '-ch'
const query = '?project_id=' + project
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
const detail = id => files + '/' + id
const contract = (mode, args) => JSON.parse(execFileSync('.venv/bin/python', [
  '-m', 'tests.support.file_fixed_records', project, mode, JSON.stringify(args),
], { cwd: 'backend', encoding: 'utf8' }).trim().split('\n').at(-1))
const clip = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64:d=9',
  '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
const calls = []
const provider = createServer(async (req, res) => {
  for await (const part of req) assert.ok(part)
  calls.push(req.method + ' ' + req.url)
  if (req.url.endsWith('/content')) {
    res.writeHead(200, { 'content-type': 'video/mp4' })
    res.end(clip)
    return
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ id: 'local', status: req.method === 'POST' ? 'queued' : 'completed' }))
})
try {
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve))
  await post('/api/v1/llm/providers', { id: project, name: project, provider_key: 'openai', api_key: 'synthetic',
    base_url: 'http://127.0.0.1:' + provider.address().port })
  await post('/api/v1/llm/models', { id: project, name: 'sora-test', category: 'video', provider_id: project })
  await post(studio + '/projects', { id: project, name: project, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: project, index: 1, title: chapter, raw_text: '兄弟交谈。' })
  const upload = color => client.post(files + '/upload', { multipart: {
    project_id: project, file: { name: project + color + '.png', mimeType: 'image/png', buffer: execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1',
    ]) },
  } }).then(data)
  const image = await upload('red')
  const next = await upload('blue')
  const legacy = await upload('green')
  await data(await client.patch(detail(legacy.id), { data: { usage: { project_id: project, chapter_id: chapter,
    usage_kind: 'directing_take', source_ref: randomUUID().replaceAll('-', '') } } }))
  const shot = contract('shoot', { image: image.id })
  console.log(project, image.id, next.id, shot)
  let result
  for (let i = 0; i < 180; i++) {
    result = await get('/api/v1/film/tasks/' + shot.task + '/result')
    if (result.stage === 'finished') break
    await page.waitForTimeout(500)
  }
  assert.equal(result.status, 'succeeded', JSON.stringify([result.error, calls]))
  const video = result.outputs[0].file_id
  const initial = await get(detail(video))
  const take = initial.fixed_locations[0].record_id
  assert.deepEqual(initial.fixed_locations.map(item => item.kind), ['take'])
  assert.equal(calls.filter(key => key.startsWith('POST ')).length, 1)
  const baseline = [...calls]
  const unverified = await get(detail(legacy.id))
  assert.deepEqual(unverified.fixed_locations, [])
  assert.equal(unverified.usage_status, 'unknown')
  assert.equal(unverified.unverified_directing_usages.length, 1)
  assert.equal((await client.delete(detail(legacy.id) + query)).status(), 409)
  await page.goto(web + '/files')
  await page.getByRole('button', { name: '预览' + legacy.name, exact: true }).click()
  await page.getByRole('dialog').getByText('制作登记未核实，保留原件').waitFor()
  await page.keyboard.press('Escape')
  const check = async (id, records) => {
    const path = detail(id)
    const view = await get(path)
    assert.equal(view.usage_status, 'in_use')
    assert.equal(view.can_request_deletion, false)
    assert.deepEqual(view.unverified_directing_usages, [])
    assert.deepEqual(view.fixed_locations.map(item => item.record_id).sort(), [...records].sort())
    assert.equal((await client.delete(path + query)).status(), 409)
    assert.deepEqual(await data(await page.request.get(path)), view)
    await page.goto(web + '/files')
    await page.getByRole('button', { name: '预览' + view.name, exact: true }).click()
    const modal = page.getByRole('dialog')
    for (const record of records) await modal.getByText('#' + record).waitFor()
    await page.keyboard.press('Escape')
  }
  await check(image.id, [shot.plan, shot.prompt])
  await check(video, [take])
  const derived = contract('derive', { ...shot, take, video, next: next.id })
  console.log(video, take, derived)
  await check(image.id, [shot.plan, shot.prompt])
  await check(next.id, [derived.changed])
  await check(video, [take, derived.cut])
  contract('release', { ...shot, ...derived })
  await check(video, [take])
  await check(image.id, [shot.plan, shot.prompt])
  const cuts = contract('confirm', { ...shot, take })
  console.log('active cut changed', cuts)
  await check(video, [take, cuts.fixed])
  assert.deepEqual(await get(detail(legacy.id)), unverified)
  const idle = await get(detail(next.id))
  assert.equal(idle.usage_status, 'unused')
  assert.equal(idle.deletion_project_id, project)
  assert.deepEqual(await (await client.get(detail(video) + '/download')).body(), clip)
  assert.deepEqual(calls, baseline)
  console.log('verified', calls)
} finally {
  provider.close()
  await client.dispose()
  await browser.close()
}
