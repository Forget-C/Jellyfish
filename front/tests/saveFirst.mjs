import assert from 'node:assert/strict'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function saveFirstTrial({ page, list, canvas, shot, studio, query, read, controls, image, api, baseline, other, uploadStill, mode }) {
  const single = mode === 'single'
  const id = canvas.document.cards.find(c => c.type === 'model.image').id
  const title = canvas.document.display_titles['card:' + id] || id
  const path = suffix => studio + '/generation-canvases/' + canvas.id + suffix + query
  const current = () => read(path(''))
  const runtime = () => read(path('/runtime'))
  const model = doc => doc.cards.find(c => c.id === id).model_id
  const post = suffix => page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/' + suffix + '?'))
  const button = name => page.getByRole('button', { name, exact: true })
  const drawer = page.getByRole('complementary', { name: '生成控制' })
  const review = async () => {
    if (single) return button('预检运行').click()
    await closeCanvasDetails(page)
    await button('生成控制').click()
    const expand = drawer.getByRole('button', { name: canvas.document.display_titles['card:' + shot.id] || shot.name, exact: true })
    if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click()
    await drawer.getByRole('article').filter({ hasText: 'gpt-image-1' }).getByRole('checkbox').check()
    await button('核对本次生成').click()
  }
  const attempts = []
  page.on('request', r => {
    if (r.method() === 'POST' && /\/(precheck|runs|run-selection)$/.test(new URL(r.url()).pathname)) attempts.push(r.url())
  })
  console.log(mode, canvas.id, id, title, '保存失败留住模型，不预检不发。换图或撤模型拒旧确认，排除唯一项不可发，移动和改回等值后仅新图一次')
  const before = await read(controls)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(list)
  await page.getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + canvas.id)
  const detail = await openCanvasCard(page, id)
  const failed = []
  const match = '**/generation-canvases/' + canvas.id + '?*'
  await page.route(match, route => {
    if (route.request().method() !== 'PUT') return route.continue()
    failed.push(model(route.request().postDataJSON().document))
    return route.fulfill({ status: 422, json: { code: 422, message: '受控保存失败', data: {
      code: 'SAVE_FAILED', message: '受控保存失败', target: {}, blocks: ['save'],
    } } })
  })
  await detail.getByRole('combobox', { name: '选择模型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('gpt-image-1', { exact: true }).click()
  await review()
  await page.getByRole('alert').filter({ hasText: 'SAVE_FAILED' }).first().waitFor({ timeout: 5000 })
  assert.equal(failed[0], 'story-image-model')
  assert.deepEqual(attempts, [])
  assert.equal((await current()).revision, canvas.revision)
  await page.unroute(match)
  const check = async (file, again = false) => {
    const pending = post('precheck')
    if (again) await review()
    else await button(single ? '预检运行' : '核对本次生成').click()
    const preview = (await (await pending).json()).data
    const saved = await current()
    assert.equal(model(saved.document), 'story-image-model')
    assert.equal(preview.revision, saved.revision)
    assert.deepEqual(preview.execution_nodes, [id])
    assert.deepEqual(preview.input.media.map(item => item.file_id), [file])
    assert.ok(preview.can_run)
    if (!single) await drawer.locator('summary').filter({ hasText: title }).click()
    const panel = single ? page.getByRole('dialog', { name: '运行预检' }) : drawer
    await panel.locator('.generation-run-preview-media img[data-preview-file-id="' + file + '"]').waitFor()
    console.log('正式预检', saved.revision, file)
    return preview
  }
  const old = await check(image)
  const replacement = await uploadStill()
  const bytes = await (await other.request.get(studio + '/files/' + replacement + '/download')).body()
  const source = canvas.document.cards.find(c => c.type === 'content.image' && c.file_id === image)
  const swap = async (file, modelId = 'story-image-model') => {
    const { document, revision } = await current()
    document.cards.find(c => c.id === source.id).file_id = file
    document.cards.find(c => c.id === id).model_id = modelId
    await read(path(''), { document, request_id: crypto.randomUUID(), expected_revision: revision }, 'PUT')
    assert.deepEqual((await current()).document, document)
  }
  const submit = async preview => {
    const pending = post(single ? 'runs' : 'run-selection')
    await page.getByRole('button', { name: single ? /^(?:仍然)?生成图片$/ : '确认生成就绪项' }).click()
    const response = await pending
    const payload = response.request().postDataJSON()
    if (!single) assert.deepEqual(payload.map(c => c.card_id), [id])
    const { request_id, preview_token } = single ? payload : payload[0]
    assert.equal(preview_token, preview.preview_token)
    return { response, data: (await response.json()).data, command: { request_id, preview_token } }
  }
  await other.goto(page.url())
  await openCanvasCard(other, id)
  const reject = async preview => {
    const stale = await submit(preview)
    if (single) {
      assert.equal(stale.response.status(), 409)
      assert.equal(stale.data.code, 'PREVIEW_STALE')
    } else assert.equal(stale.data[0].status, 'stale')
    await page.getByText(single ? /重新预检/ : /输入过期/).first().waitFor()
    assert.deepEqual((await runtime()).runs, [])
    assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
    assert.deepEqual((await read(controls)).media_calls, [])
  }
  const reopen = async () => {
    await page.reload()
    await openCanvasCard(page, id)
    return check(replacement, true)
  }
  await swap(replacement)
  await reject(old)
  const changed = await reopen()
  await swap(replacement, null)
  await reject(changed)
  const blocked = await read(path('/precheck'), { card_id: id })
  assert.equal(blocked.can_run, false)
  assert.ok(blocked.diagnostics.some(issue => issue.code === 'MODEL_REQUIRED'))
  await swap(replacement)
  const fresh = await reopen()
  if (!single) {
    const included = drawer.getByRole('checkbox', { name: '本次提交 ' + title })
    await included.uncheck()
    assert.ok(await button('确认生成就绪项').isDisabled())
    await included.check()
  }
  const card = other.locator('article[data-card-id="' + id + '"]')
  const x = (await card.boundingBox()).x
  await card.getByRole('button', { name: /^移动布局：/ }).press('Shift+ArrowRight')
  assert.notEqual((await card.boundingBox()).x, x)
  assert.equal((await current()).revision, fresh.revision)
  await swap(image)
  await swap(replacement)
  const saved = await current()
  const { response, data, command } = await submit(fresh)
  assert.ok(response.ok(), JSON.stringify(data))
  const receipt = single ? data : data[0].receipt
  assert.deepEqual(await read(path('/run-receipt'), command), receipt)
  assert.equal(receipt.card_id, id)
  assert.equal(receipt.production.position_id, 'opening')
  assert.equal(receipt.task_ids.length, 1)
  let state
  for (let i = 0; i < 100; i++) {
    state = await runtime()
    if (state.runs[0]?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.deepEqual(state.runs.map(r => r.id), [receipt.run_id])
  const [node] = state.runs[0].nodes
  assert.equal(node.task_id, receipt.task_ids[0])
  assert.equal(node.outputs.length, 1)
  assert.equal(state.current_outputs[id][0].file_id, node.outputs[0].file_id)
  assert.equal(node.status, 'succeeded')
  assert.deepEqual((await current()).document, saved.document)
  const after = await read(controls)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'video_posts']) {
    assert.deepEqual(after[key], before[key])
  }
  const calls = after.media_calls
  assert.equal(calls.length, 1)
  const { images, prompt, model: used } = calls[0].body
  assert.equal(calls[0].path, '/v1/images/edits')
  assert.equal(calls[0].body.n, 1)
  assert.equal(prompt, '晨光落在厂房image 1')
  assert.equal(used, 'gpt-image-1')
  assert.equal(images.length, 1)
  assert.ok(Buffer.from(images[0].image_url.split(',')[1], 'base64').equals(bytes))
  assert.equal(node.basis.input.text, prompt)
  assert.deepEqual(node.basis.input.media.map(item => item.file_id), [replacement])
  assert.equal(attempts.length, 6)
  console.log('改回后', saved.revision, command.request_id, receipt.run_id, node.task_id, node.outputs)
}
