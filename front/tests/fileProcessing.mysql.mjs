// 使用 file_media_access.py 的隔离环境。S12A_PENDING=1 时等 pending verified 后启动实际 Worker。
import { execFileSync } from 'node:child_process'
import { openCanvasCard, openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
// 在 e6f42c0bf 后端和 Worker 运行 seed，再切回当前版传入输出的项目、画布与视频编号。
const [mode, project, canvasId, videoId] = process.argv.slice(2)
const id = project ?? randomUUID().slice(0, 8)
const chapter = id + '-chapter'
const client = await request.newContext({ baseURL: backend })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(15000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
async function verifyProcessing() {
  if (!project) {
    await post(studio + '/projects', { id, name: id, style: '真人都市' })
    await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
  }
  const query = '?project_id=' + id
  const create = () => post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
  const canvas = project ? await get(studio + '/generation-canvases/' + canvasId + query) : await create()
  const path = studio + '/generation-canvases/' + canvas.id
  const url = web + '/projects/' + id + '/chapters/' + chapter + '/canvases/' + canvas.id
  const clip = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:r=10:d=1',
    '-f', 'lavfi', '-i', 'color=blue:s=64x64:r=10:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-filter_complex', 'concat=n=2:v=1:a=0', '-map', '2:a', '-c:v', 'libx264', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', '-'])
  const source = project ? await get(files + '/' + videoId) : await data(await client.post(files + '/upload', { multipart: {
    project_id: id, file: { name: id + '.mp4', mimeType: 'video/mp4', buffer: clip },
  } }))
  console.log(id, canvas.id, source.id)
  const processors = ['pick_frame', 'audio_track', 'last_frame']
  const doc = project ? canvas.document : { ...canvas.document, cards: [...canvas.document.cards,
    { id: 'clip', type: 'content.video', file_id: source.id },
    ...processors.map(id => ({ id, type: 'processor.' + id }))],
    edges: processors.map(id => ({ id, source_card: 'clip', source_port: 'video', target_card: id, target_port: 'video' })),
    input_order: Object.fromEntries(processors.map(id => [id, { video: [id] }])) }
  if (!project) await data(await client.put(path + query, { data: { request_id: randomUUID(), expected_revision: canvas.revision, document: doc } }))
  const list = async () => (await get(files + query)).items
  const detail = file => get(files + '/' + file)
  const uses = async () => (await detail(source.id)).canvas_locations.map(row => row.card_id).sort()
  await page.goto(url)
  const manual = page.locator('[data-card-id="pick_frame"]')
  const picker = page.getByRole('dialog').filter({ has: page.getByRole('slider', { name: '视频时间位置' }) })
  if (!project) {
    await manual.press('Enter')
    await page.locator('.wb-details:visible').getByRole('button', { name: '选择画面', exact: true }).click()
    await picker.getByRole('slider').fill('200')
    const before = await list()
    assert.ok(!before.some(item => item.name.startsWith('选帧-')))
    await picker.getByRole('button', { name: '使用此帧', exact: true }).click()
    await manual.getByText('已选 0.200 秒', { exact: true }).waitFor()
    if (process.env.S12A_PENDING === '1') {
      assert.deepEqual(await uses(), ['audio_track', 'clip', 'last_frame'])
      assert.deepEqual(before.map(item => item.id), [source.id])
      assert.equal((await client.delete(files + '/' + source.id)).status(), 409)
      console.log('pending verified')
    }
    for (let i = 0; i < 200 && (await list()).length < 4; i++) await page.waitForTimeout(300)
  }
  const items = await list()
  assert.equal(items.length, 4)
  if (mode === 'seed') return
  assert.deepEqual(await uses(), ['clip', 'last_frame'])
  console.log('source use verified')
  assert.equal((await client.delete(files + '/' + source.id)).status(), 409)
  const saved = items.filter(item => item.id !== source.id)
  console.log(saved.map(item => [item.name, item.id]))
  const download = async file => {
    const response = await client.get(files + '/' + file + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  assert.deepEqual(await download(source.id), clip)
  const originals = new Map()
  const outputCards = { '视频音轨': 'audio_track', '视频尾帧': 'last_frame', '选帧-200ms': 'pick_frame' }
  for (const item of saved) {
    const card = outputCards[item.name]
    assert.ok(card)
    const info = await detail(item.id)
    assert.deepEqual(info.canvas_locations.map(row => [row.card_id, row.kind]), [[card, 'current_output']])
    assert.ok(info.usages.some(row => row.source_ref === canvas.id + ':media:' + card))
    assert.equal(info.usage_count, 1)
    const bytes = await download(item.id)
    originals.set(item.id, bytes)
    const decode = args => execFileSync('ffmpeg', ['-v', 'error', '-i', '-', ...args, '-'], { input: bytes })
    if (card === 'audio_track') {
      const pcm = decode(['-ar', '8000', '-ac', '1', '-f', 's16le'])
      let crossings = 0
      for (let i = 8000; i < 24000; i += 2) {
        if (pcm.readInt16LE(i - 2) < 0 && pcm.readInt16LE(i) >= 0) crossings++
      }
      assert.ok(Math.abs(crossings - 440) < 3, String(crossings))
    } else {
      const rgb = decode(['-pix_fmt', 'rgb24', '-f', 'rawvideo'])
      const channel = card === 'pick_frame' ? 0 : 2
      assert.ok(rgb[channel] > 230 && rgb[2 - channel] < 20)
    }
    await page.goto(web + '/projects/' + id + '?tab=files')
    await page.getByRole('button', { name: '预览' + item.name }).click()
    await page.locator('a[href*="' + canvas.id + '?card=' + card + '"]').first().waitFor()
  }
  await page.goto(url)
  await manual.press('Enter')
  await page.locator('.wb-details:visible').getByRole('button', { name: '重新选帧', exact: true }).click()
  await picker.getByRole('slider').fill('1500')
  await picker.getByRole('button', { name: '取消', exact: true }).click()
  await page.reload()
  await manual.getByText('已选 0.200 秒', { exact: true }).waitFor()
  assert.equal((await list()).length, 4)
  await page.goto(web + '/projects/' + id + '?tab=files')
  const disconnected = { ...doc, cards: doc.cards.filter(card => card.id !== 'clip'), edges: [], input_order: {} }
  await data(await client.put(path + query, { data: { request_id: randomUUID(), expected_revision: 1, document: disconnected } }))
  await page.goto(url)
  await manual.getByText('已选 0.200 秒', { exact: true }).waitFor()
  assert.deepEqual(await uses(), [])
  for (const item of saved) {
    const active = (await detail(item.id)).canvas_locations.map(row => row.card_id)
    assert.deepEqual(active, item.name === '选帧-200ms' ? ['pick_frame'] : [])
    assert.deepEqual(await download(item.id), originals.get(item.id))
  }
  await page.goto(web + '/projects/' + id + '?tab=files')
  await data(await client.delete(path + query + '&expected_revision=2'))
  assert.deepEqual((await list()).map(item => item.id).sort(), items.map(item => item.id).sort())
  assert.deepEqual(await uses(), [])
  const reader = await request.newContext({ baseURL: backend, extraHTTPHeaders: { 'X-Synth-User': 'reader' } })
  try {
    for (const scope of ['read', 'none']) {
      await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [id]: scope } } }))
      await rename(grants + '.new', grants)
      for (const item of saved) {
        const access = await reader.get(files + '/' + item.id + '/download')
        if (scope === 'read') assert.deepEqual(await access.body(), originals.get(item.id))
        else assert.equal(access.status(), 404)
        assert.equal((await reader.get(files + '/' + item.id, { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)
      }
    }
  } finally {
    await reader.dispose()
  }
  for (const item of saved) {
    const retained = await detail(item.id)
    assert.deepEqual(retained.canvas_locations, [])
    assert.deepEqual(retained.usages.map(row => row.usage_kind), ['generated'])
    assert.deepEqual(await download(item.id), originals.get(item.id))
    if (item.name === '视频尾帧') continue
    const next = await create()
    const type = item.name === '视频音轨' ? 'audio' : 'image'
    await page.goto(url.replace(canvas.id, next.id))
    await openCardList(page)
    await page.getByRole('button', { name: type === 'audio' ? '音频卡' : '图片卡', exact: true }).click()
    const card = await page.locator('[data-card-id][data-card-type="content.' + type + '"]').getAttribute('data-card-id')
    const edit = await openCanvasCard(page, card)
    if (type === 'audio') {
      await edit.getByRole('button', { name: '添加媒体', exact: true }).click()
      await page.getByRole('menuitem', { name: '从项目文件选择' }).click()
    } else {
      await edit.getByRole('button', { name: '从素材中选择', exact: true }).click()
    }
    const library = page.getByRole('dialog', { name: '项目文件库' })
    await library.getByRole('button', { name: '选用 ' + item.name, exact: true }).click()
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(next.id))
    await page.getByRole('button', { name: '保存画布', exact: true }).click()
    assert.equal((await response).status(), 200)
    const reopened = await get(studio + '/generation-canvases/' + next.id + query)
    assert.equal(reopened.document.cards.find(row => row.id === card).file_id, item.id)
  }
  console.log('retained and reselected')
}

try {
  await verifyProcessing()
} finally {
  await browser.close()
  await client.dispose()
}
