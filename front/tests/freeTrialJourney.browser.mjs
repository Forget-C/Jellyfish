import { openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const matrix = process.env.CANVAS_LAYOUT_MATRIX === '1'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-free-trial-', port: matrix ? 29395 : 29393, apiPort: matrix ? 28395 : 28393, env: {
    CANVAS_FREE_TRIAL_IMAGES: matrix ? '0' : '1',
    CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ hasTouch: matrix, viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.locator('a[href="/canvases"]').first().click()
  await page.getByRole('button', { name: /新建画布/ }).click()
  await page.waitForURL(/\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  const path = studio + '/generation-canvases/' + id
  const save = data => send(path, { request_id: crypto.randomUUID(), expected_revision: data.revision,
    document: data.document }, 'PUT')
  const runs = async () => (await send(path + '/runtime')).runs
  const prompts = async () => (await send(controls)).media_calls.map(call => call.body.prompt)
  const finish = async receipt => {
    for (let i = 0; i < 100; i++) {
      const run = (await runs()).find(item => item.id === receipt.run_id)
      if (run?.lifecycle === 'finished') {
        assert.deepEqual(run.nodes.map(n => [n.card_id, n.status]), [[card.id, 'succeeded']])
        const [output] = run.nodes[0].outputs
        const file = await page.request.get(studio + '/files/' + output.file_id + '/download')
        assert.ok(file.ok() && (await file.body()).length)
        return run
      }
      await page.waitForTimeout(150)
    }
    assert.fail('试拍未完成')
  }
  await openCardList(page, '模型生成')
  await button('图片生成卡').click()
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' &&
    new URL(r.url()).pathname.endsWith('/' + id) && r.request().postData().includes('晨光'))
  await page.getByRole('textbox', { name: '模型正文', exact: true }).fill('晨光')
  assert.ok((await saved).ok())
  const initial = await send(path)
  assert.ok(!initial.project_id && !initial.document.fixed_source)
  assert.equal(initial.document.cards.length, 1)
  const [card] = initial.document.cards
  assert.equal(card.type, 'model.image')
  card.model_id = 'story-image-model'
  card.config = { count: 1, target_ratio: '1:1', resolution_profile: 'standard' }
  await save(initial)
  const preview = await send(path + '/precheck', { card_id: card.id })
  assert.equal(preview.input?.text, '晨光', JSON.stringify(preview.diagnostics))
  assert.deepEqual(await prompts(), [])
  const first = await finish(await send(path + '/runs', { request_id: crypto.randomUUID(), preview_token: preview.preview_token }))
  assert.ok(!first.production)
  assert.deepEqual(await prompts(), ['晨光'])
  const upload = async (name, mimeType, buffer) => {
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      usage_kind: 'generation_upload', file: { name, mimeType, buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.id
  }
  const image = color => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const ref = await upload('blue.png', 'image/png', image('blue'))
  const movie = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi',
    '-i', 'testsrc2=s=128x128:r=10:d=1', '-c:v', 'libx264', '-bf', '0', '-threads', '1',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
  const clip = await upload('test.mp4', 'video/mp4', movie)
  const next = await send(path)
  next.document.cards[0].config.count = 3
  next.document.cards[0].prompt.segments[0].text = '夕阳'
  next.document.cards.push({ id: 'door', type: 'direction.shot', name: '开门',
    productions: [{ model_card_id: card.id, position_id: 'first', role: 'start_frame' }],
    production_positions: [{ position_id: 'first', purpose: 'start_frame' },
      { position_id: 'live', purpose: 'live_action', external_sources: [{ card_id: 'clip', file_id: clip }] }] },
  { id: 'ref', type: 'content.image', file_id: ref }, { id: 'clip', type: 'content.video', file_id: clip })
  await save(next)
  await page.reload()
  await button('生成控制').click()
  const drawer = page.getByRole('complementary', { name: '生成控制' })
  await drawer.getByText('开门', { exact: true }).click()
  assert.ok(await button('核对本次生成').isDisabled())
  await drawer.locator('article').getByRole('checkbox').check()
  const responseFor = suffix => page.waitForResponse(r => r.request().method() === 'POST' &&
    new URL(r.url()).pathname.endsWith('/' + suffix)).then(async response => (await response.json()).data)
  const review = responseFor('precheck')
  await button('核对本次生成').click()
  const redo = await review
  assert.equal(redo.input.text, '夕阳')
  assert.deepEqual(await prompts(), ['晨光'])
  const accepted = responseFor('run-selection')
  await button('确认生成就绪项').click()
  const items = await accepted
  assert.deepEqual(items.map(item => [item.card_id, item.status]), [[card.id, 'accepted']])
  const second = await finish(items[0].receipt)
  assert.equal(second.production.position_id, 'first')
  assert.deepEqual(await prompts(), ['晨光', '夕阳'])
  assert.deepEqual(second.nodes[0].outputs.map(item => item.source.position), [0, 1, 2])
  const [left, right] = second.nodes[0].outputs.map(output => output.file_id)
  const results = page.getByRole('complementary', { name: '画布成果' })
  const open = async () => {
    await page.reload()
    await button('画布成果').click()
    await results.getByRole('button', { name: '镜头选片' }).click()
    await button('试看 · ' + left.slice(0, 8)).click()
    await results.locator('img[data-preview-file-id]').first().evaluate(img => img.decode())
    assert.equal(await button('试看 · ' + ref.slice(0, 8)).count(), 0)
    assert.equal(await button('试看 · ' + first.nodes[0].outputs[0].file_id.slice(0, 8)).count(), 0)
  }
  await open()
  await button('对比 · ' + right.slice(0, 8)).click()
  await results.locator('img[data-preview-file-id]').nth(1).evaluate(img => img.decode())
  const positions = async () => (await send(path)).document.cards.find(c => c.id === 'door').production_positions
  assert.ok(!(await positions())[0].selection)
  await button('选用 ' + card.id + ' · 结果 1').click()
  await button('选用 clip · 外部成果').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await open()
  assert.deepEqual((await positions()).map(item => item.selection.file_id), [left, clip])
  assert.equal((await positions())[0].selection.run_id, second.id)
  await results.getByRole('button', { name: '定位镜头' }).first().click()
  await page.waitForFunction(() => document.activeElement?.closest('[data-card-id]')?.dataset.cardId === 'door')
  const project = 'canvas-project'
  await send(studio + '/chapters', { id: 'contrast', project_id: project, title: '对照', index: 1, raw_text: '夜色' })
  const chapter = await send(studio + '/chapters/contrast/canvases?project_id=' + project + '&request_id=' +
    crypto.randomUUID(), undefined, 'POST')
  assert.notEqual(chapter.id, id)
  assert.equal(chapter.project_id, project)
  assert.equal(chapter.document.fixed_source.chapter_id, 'contrast')
  await page.goto(origin + '/projects/' + project + '/chapters/contrast/canvases/' + chapter.id)
  await button('画布成果').click()
  await results.getByText('暂无画布文件').waitFor()
  await page.goto(origin + '/canvases/' + id)
  await button('生成控制').waitFor()
  assert.deepEqual((await positions()).map(item => item.selection.file_id), [left, clip])
  const history = await runs()
  assert.equal(history.length, 2)
  for (const before of [first, second]) {
    const after = history.find(run => run.id === before.id)
    assert.deepEqual(after.production, before.production)
    assert.deepEqual(after.nodes[0].outputs, before.nodes[0].outputs)
  }
  assert.deepEqual(await prompts(), ['晨光', '夕阳'])
  assert.deepEqual((await send(controls)).media_calls, [preview, redo].map((checked, index) => ({
    path: '/v1/images/generations',
    body: { prompt: checked.input.text, model: checked.model.name, size: '1024x1024', n: index ? 3 : 1, response_format: 'url' },
  })))
  const totals = await send(controls)
  assert.deepEqual([totals.calls, totals.check_calls], [[], []])
  for (const [batch, run] of [first, second].entries()) {
    const checked = [preview, redo][batch]
    const { body } = totals.media_calls[batch]
    assert.deepEqual(checked.model.params, { target_ratio: '1:1', resolution_profile: 'standard', count: body.n })
    assert.equal(run.nodes[0].outputs.length, body.n)
    for (const [position, output] of run.nodes[0].outputs.entries()) {
      assert.equal(output.source.position, position)
      const file = await page.request.get(studio + '/files/' + output.file_id + '/download')
      assert.ok(file.ok())
      const bytes = await file.body()
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      const decoded = await page.evaluate(async ({ data, layout }) => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + data
        await image.decode()
        if (layout) return image.naturalWidth > 0 && image.naturalHeight > 0
        const size = image.naturalWidth + 'x' + image.naturalHeight
        const ctx = document.createElement('canvas').getContext('2d')
        const markers = [192, 512, 832].map(x => {
          ctx.drawImage(image, x, 512, 1, 1, 0, 0, 1, 1)
          return Array.from(ctx.getImageData(0, 0, 1, 1).data)
        })
        return { size, markers }
      }, { data: bytes.toString('base64'), layout: matrix })
      if (matrix) assert.ok(decoded)
      else {
        assert.equal(decoded.size, body.size)
        const background = batch ? [0, 128, 128, 255] : [0, 0, 128, 255]
        assert.deepEqual(decoded.markers, [0, 1, 2].map(index =>
          index === position ? [255, 255, 255, 255] : background))
      }
    }
  }
  console.log(id, first.id, second.id)
  if (matrix) {
    const { trialLayout, pendingLayout } = await import('./trialLayout.mjs')
    const layout = await send(path)
    layout.document.cards[0].prompt.segments[0].text = '日落湖面。'.repeat(120) + '片尾'
    layout.document.cards.push({ id: 'exit', type: 'direction.shot', name: '离开',
      production_positions: [{ position_id: 'end', purpose: 'segment' }] })
    await save(layout)
    const baseline = await send(path)
    await trialLayout(page, left, right)
    assert.equal((await send(path)).revision, baseline.revision)
    const draft = await device({ hasTouch: true, viewport: { width: 767, height: 800 } })
    await pendingLayout(draft, origin)
    assert.deepEqual(await prompts(), ['晨光', '夕阳'])
  }
} finally { await cleanup() }
