// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
// 先停 Worker，打印 revoked 后在同环境 backend 运行 python -m tests.support.file_media_worker。
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?(?:t\d{2}\.\w+|s12a\d{2})\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const [a, b, c] = ['-a', '-b', '-c'].map(s => run + s)
const admin = await request.newContext({ baseURL })
const headers = { 'X-Synth-User': 'operator' }
const member = await request.newContext({ baseURL, extraHTTPHeaders: headers })
async function grant(source, target, manager = false) {
  await writeFile(grants + '.new', JSON.stringify({
    tenant_admins: { default: manager ? ['operator'] : [] },
    default: { operator: { [a]: source, [b]: target, [c]: 'operate' } },
  }))
  await rename(grants + '.new', grants)
  console.log(run, new Date().toISOString(), source, target, { manager })
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const provider = await createImageProvider(admin)
const browser = await chromium.launch()
try {
  for (const id of [a, b, c]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const upload = async (project_id, buffer) => data(await admin.post(files + '/upload', { multipart: {
    project_id, file: { name: project_id + '.png', mimeType: 'image/png', buffer },
  } }))
  const source = await upload(a, provider.images[0])
  const other = await upload(c, provider.images[1])
  const file = files + '/' + source.id
  await data(await admin.put(file + '/projects/' + b + '?request_id=' + randomUUID()))
  await grant('none', 'none', true)
  assert.equal((await data(await member.get(file))).read_basis, 'tenant_admin')
  assert.deepEqual(await (await member.get(file + '/download')).body(), provider.images[0])
  await grant('none', 'none')
  assert.equal((await member.get(file + '/download')).status(), 404)
  await grant('operate', 'read')
  const canvases = studio + '/generation-canvases'
  const canvas = await data(await member.post(canvases, { data: { name: run } }))
  const path = canvases + '/' + canvas.id
  console.log(run, canvas.id, source.id, other.id)
  const read = async () => (await data(await member.get(path))).document
  await data(await member.put(path, { data: { expected_revision: canvas.revision, request_id: randomUUID(), document: {
    ...canvas.document, cards: [{ id: 'one', type: 'content.image' },
      { id: 'consumer', type: 'model.image', model_id: provider.id, prompt: { segments: [{ id: 'p', kind: 'text', text: run }] }, config: { count: 2 } }],
    edges: [{ id: 'link', source_card: 'one', source_port: 'image', target_card: 'consumer', target_port: 'image' }],
    input_order: { consumer: { image: ['link'] } },
  } } }))
  const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
  page.setDefaultTimeout(10000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await page.goto(web + '/canvases/' + canvas.id)
  const detail = await openCanvasCard(page, 'one')
  const select = async image => {
    await detail.getByRole('button', { name: /^(从素材中选择|选择素材)$/ }).click()
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(canvas.id))
    const picker = page.getByRole('dialog', { name: '文件管理' })
    const choice = picker.getByRole('button', { name: '选用 ' + image.name })
    await choice.waitFor()
    if (image === other) assert.equal(await picker.getByRole('button', { name: '选用 ' + source.name }).count(), 0)
    await choice.click()
    await data(await saved)
    await page.reload()
    await openCanvasCard(page, 'one')
    await detail.getByRole('img', { name: '图片预览' }).evaluate(img => img.decode())
    assert.equal((await read()).cards.find(card => card.id === 'one').file_id, image.id)
  }
  await select(source)
  await grant('read', 'read')
  assert.equal((await member.delete(file + '/projects/' + a + '?request_id=' + randomUUID())).status(), 403)
  assert.deepEqual(await (await member.get(file + '/download')).body(), provider.images[0])
  await grant('none', 'read')
  assert.deepEqual(await (await member.get(file + '/download')).body(), provider.images[0])
  const remaining = await data(await member.get(file))
  assert.deepEqual(Object.keys(remaining.projects), [b])
  assert.equal(remaining.read_basis, 'project')
  await page.reload()
  const consumer = await openCanvasCard(page, 'consumer')
  await consumer.getByRole('region', { name: '关联来源' }).getByRole('button', { name: /@图片1/ }).click()
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(canvas.id))
  await page.getByRole('button', { name: '采用为参考图' }).click()
  await data(await saved)
  const before = await read()
  const submit = async () => {
    await consumer.getByRole('button', { name: '预检运行', exact: true }).click()
    const accepted = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes(path + '/runs?'))
    await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
    const response = await accepted
    const receipt = await data(response)
    console.log(receipt.task_ids)
    return { task: receipt.task_ids[0], body: response.request().postDataJSON() }
  }
  const submission = await submit()
  await grant('none', 'none')
  for (const suffix of ['', '/download', '/thumbnail']) assert.equal((await member.get(file + suffix)).status(), 404)
  const range = await member.get(file + '/download', { headers: { Range: 'bytes=7-80' }, maxRedirects: 0 })
  assert.equal(range.status(), 404)
  assert.equal(range.headers()['content-range'], undefined)
  assert.deepEqual(await (await admin.get(file + '/download')).body(), provider.images[0])
  assert.deepEqual(Object.keys((await data(await admin.get(file))).projects).sort(), [a, b])
  assert.deepEqual(await read(), before)
  console.log('revoked, start worker')
  const result = async task => {
    for (let i = 0; i < 180; i++) {
      const record = await data(await member.get('/api/v1/film/tasks/' + task + '/result'))
      if (record.stage === 'finished') return record
      await page.waitForTimeout(500)
    }
    assert.fail('Worker 未完成任务')
  }
  const denied = await result(submission.task)
  console.log(denied.status, denied.error, provider.calls.length)
  assert.equal(denied.status, 'failed')
  assert.equal(denied.error, 'input_file_missing')
  assert.equal(provider.calls.length, 0)
  const retry = await member.post(path + '/runs', { data: { ...submission.body, request_id: randomUUID() } })
  assert.equal((await retry.json()).data.code, 'PREVIEW_STALE')
  assert.equal(retry.status(), 409)
  await page.reload()
  await openCanvasCard(page, 'one')
  await detail.getByText('文件信息不可用').waitFor()
  await select(other)
  const after = await read()
  assert.deepEqual(after.edges, before.edges)
  assert.deepEqual(after.cards.find(card => card.id === 'consumer'), before.cards.find(card => card.id === 'consumer'))
  await openCanvasCard(page, 'consumer')
  const success = await result((await submit()).task)
  console.log(success.status, success.error, provider.calls.length)
  assert.equal(success.status, 'succeeded')
  const output = await data(await member.get(files + '/' + success.outputs[0].file_id))
  assert.ok(Date.parse(output.generated_at))
  assert.equal(output.generation_task_id, success.task_id)
  assert.equal(provider.calls.length, 1)
  assert.equal(provider.calls[0].path, '/images/edits')
  assert.equal(provider.calls[0].body.images.length, 1)
  const sent = provider.calls[0].body.images[0].image_url
  assert.deepEqual(Buffer.from(sent.split(',')[1], 'base64'), provider.images[1])

  // 普通内容卡不属于画布自产成果，单独建立项目成果核对领取时的读取权限。
  const chapter = a + '-chapter'
  await grant('operate', 'none')
  await data(await member.post(studio + '/chapters', { data: {
    id: chapter, project_id: a, index: 1, title: chapter, raw_text: '开场。',
  } }))
  const produced = await generateImages({ client: member, web, page, id: a, chapter, modelId: provider.id })
  assert.equal(provider.calls.length, 2)
  const made = await result(produced.receipt.task_ids[0])
  const original = files + '/' + made.outputs[0].file_id + '/download'
  const bytes = await (await admin.get(original)).body()
  assert.deepEqual(bytes, provider.images[0])
  const prepare = () => member.post(produced.path + '/files/export?project_id=' + a, {
    data: { file_ids: [made.outputs[0].file_id] },
  })
  await grant('read', 'none')
  const allowed = await data(await prepare())
  assert.deepEqual(await (await member.get(allowed.download_path)).body(), bytes)
  const pending = await data(await prepare())
  await grant('none', 'none')
  assert.equal((await member.get(pending.download_path)).status(), 403)
  assert.equal((await prepare()).status(), 403)
  assert.equal((await member.get(original)).status(), 404)
  assert.deepEqual(await (await admin.get(original)).body(), bytes)
  assert.equal(provider.calls.length, 2)
  console.log('export rechecked', made.outputs[0].file_id, provider.calls.length)
} finally {
  provider.close()
  await browser.close()
  await admin.dispose()
  await member.dispose()
}
