import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { reviewReferences } from './storyboardObjectMenu.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const url = process.env.CANVAS_BROWSER_DATABASE_URL
assert.match(url ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
async function start(phase) {
  const runtime = await (phase === 'before' ? old.storyRuntime : storyRuntime)({
    port: 25527, apiPort: 25627, prefix: 's05a5-t27-',
    env: { PORTRAIT_CUTOVER: phase, CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_ACTOR_HISTORY: '1' },
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  return { ...runtime, page, ...storyboardRequests(page, runtime.api + '/test/runtime-controls') }
}
const first = await start('before')
const { studio } = first
const project_id = 'canvas-project'
const role = 'object-browser-character'
const images = studio + '/entities/character/' + role + '/images'
const scene = studio + '/projects/canvas-project/directing/chapters/history-chapter/sequences/history-scene'
const chapter = studio + '/chapters/history-chapter'
const draft = chapter + '/storyboard-drafts/' + crypto.randomUUID()
const query = '?project_id=' + project_id
const add = revision => {
  const key = crypto.randomUUID()
  return { revision, scene_id: 's1', scope: 'object', object_action: 'add', object_id: key,
    object_kind: 'character', object_name: '林渡', choices: { [key]: role }, expected_images: { [key]: 'object-browser-image' } }
}
let canvas, endpoint, original, file_id, story
try {
  const { send, page } = first
  story = (await send(chapter)).raw_text
  const division = await send(draft + query, { revision: 0, stage: 'configure',
    scenes: [{ id: 's1', title: '林渡转身', span: { start: 0, end: story.length } }],
    source_version: createHash('sha256').update(story).digest('hex') }, 'PUT')
  await send(draft + '/context' + query, add(division.revision), 'PUT')
  await page.setContent('<body style="background:orange">')
  original = await page.screenshot()
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id, file: { name: 'right.png', mimeType: 'image/png', buffer: original },
  } })
  assert.ok(upload.ok(), await upload.text())
  file_id = (await upload.json()).data.id
  const side = await send(images, { file_id, view_angle: 'RIGHT' })
  assert.equal(side.is_primary, false)
  canvas = await send(scene + '/canvases', { name: '林渡右侧' })
  endpoint = storyboardCanvasApi(studio + '/generation-canvases', canvas.id)
  const source = { canvas_id: canvas.id, card_id: 'right', port_id: 'image', position: 0 }
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: 0,
    document: withFixedSource(canvas, { ...canvas.document, cards: [
      { id: 'right', type: 'content.image', file_id },
      { id: 'lin', type: 'reference.character', name: '林渡', image_binding: { file_id, source } },
    ], edges: [{ id: 'link', source_card: 'right', source_port: 'image', target_card: 'lin', target_port: 'image_source' }],
    input_order: { lin: { image_source: ['link'] } } }) }, 'PUT')
  // 旧版公开相册操作仅用于构造目录关联已消失的旧库。
  const removed = await page.request.delete(images + '/' + side.id)
  assert.ok(removed.ok(), await removed.text())
  process.stdout.write(JSON.stringify({ canvas: canvas.id, member: side.id, file_id, digest: createHash('sha256').update(original).digest('hex') }) + '\n')
} finally { await first.cleanup() }

migratePortraitFixture()
const next = await start('resume')
try {
  const { send, page, origin } = next
  assert.deepEqual((await send(images)).items.map(item => item.file_id), ['object-browser-image'])
  const check = async () => {
    const saved = await send(endpoint)
    const card = id => saved.document.cards.find(item => item.id === id)
    assert.equal(card('lin').image_binding.file_id, file_id)
    assert.equal(card('right').file_id, file_id)
    const download = await page.request.get(studio + '/files/' + file_id + '/download')
    assert.equal(download.status(), 200)
    assert.deepEqual(await download.body(), original)
    assert.equal((await send(chapter)).raw_text, story)
    return saved
  }
  const saved = await check()
  saved.document.cards.push({ id: 'note', type: 'content.text', text: '构图备注' })
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: saved.document }, 'PUT')
  await page.goto(origin + storyboardCanvasPath(canvas))
  await page.locator('[data-card-id="lin"]').waitFor()
  await page.reload()
  await page.locator('[data-card-id="note"]').waitFor()
  await check()
  const select = (expected_revision, asset_id) => send(scene + '/objects/lin', { expected_revision, asset_id }, 'PUT')
  const inventory = () => JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', 'inventory', '--tenant-id', 'default', '--project-id', project_id,
  ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8',
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: url } })).members.find(item => item.character_id === role)
  const previous = await send(draft + query)
  assert.equal(previous.contexts.s1.objects[0].image_file_id, 'object-browser-image')
  await select(1, role)
  const row = inventory()
  assert.equal(row.decision, 'blocked')
  assert.deepEqual(row.scene_references, [{ chapter_id: 'history-chapter', sequence_id: 'history-scene', object_id: 'lin' }])
  assert.equal(row.draft_references[0].object_id, previous.contexts.s1.objects[0].id)
  await select(2, null)
  const cleared = inventory()
  assert.deepEqual(cleared.scene_references, [])
  assert.equal(cleared.decision, 'blocked')
  const replay = await page.request.put(draft + '/context' + query, { data: add(previous.revision) })
  assert.equal(replay.status(), 409, await replay.text())
  assert.match((await replay.json()).message, /角色.*固定图片/)
  assert.deepEqual((await send(draft + query)).contexts, previous.contexts)
  const reopened = await check()
  const replacement = await send(scene + '/canvases', { name: '新位置' })
  const target = storyboardCanvasApi(studio + '/generation-canvases', replacement.id)
  const { edges, input_order } = reopened.document
  const cards = reopened.document.cards.filter(item => ['lin', 'right'].includes(item.id))
  const binding = cards.find(item => item.id === 'lin').image_binding
  const copy = () => ({ request_id: crypto.randomUUID(), expected_revision: 0,
    document: withFixedSource(replacement, { ...replacement.document, edges, input_order, cards }) })
  const reject = async () => {
    const failed = await page.request.put(target, { data: copy() })
    assert.equal(failed.status(), 422, await failed.text())
    assert.equal((await send(target)).revision, 0)
  }
  // 原画布的来源不能跨画布沿用，改为新来源后仍要匹配真实输出文件。
  await reject()
  binding.source.canvas_id = replacement.id
  binding.file_id = 'object-browser-image'
  await reject()
  binding.file_id = file_id
  await send(target, copy(), 'PUT')
  assert.equal((await send(target)).document.cards.find(item => item.id === 'lin').image_binding.file_id, file_id)
  // chapterDelivery 曾依赖此 PATCH 成功触发失效。重放必须拒绝并保留原位置。
  const album = await send(images)
  const patch = await page.request.patch(images + '/' + album.items[0].id, { data: { file_id: 'costume-image' } })
  assert.equal(patch.status(), 409, await patch.text())
  assert.deepEqual(await send(images), album)
  assert.deepEqual((await send(draft + query)).contexts, previous.contexts)
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=history-chapter&draft=' + previous.id)
  await reviewReferences(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('改选已确认参考').click()
  await page.getByRole('img', { name: '林渡已选参考图' }).waitFor()
  assert.equal(await page.getByLabel('林渡的项目参考').count(), 0)
  await button('清除关联').click()
  const clearedDraft = page.waitForResponse(r => r.url().includes('/context?') && r.request().method() === 'PUT')
  await button('保存对象参考').click()
  assert.ok((await clearedDraft).ok())
  await page.reload()
  const [textOnly] = (await send(draft + query)).contexts.s1.objects
  assert.equal(textOnly.id, previous.contexts.s1.objects[0].id)
  assert.equal(textOnly.name, '林渡')
  assert.equal(textOnly.asset_id, null)
  assert.equal(textOnly.image_file_id, null)
  await check()
} finally { await next.cleanup() }
