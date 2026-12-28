import assert from 'node:assert/strict'
import { storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { assignActor, selectImage } from './lookConfirmations.mjs'

export async function checkDynamic({
  device, page, send, read, studio, controls, target, role, button, output, before, saved, second, third, other, base, url, add, capture,
}) {
  const project_id = 'canvas-project'
  const origin = new URL(page.url()).origin
  const scene = studio + '/projects/canvas-project/directing/chapters/history-chapter/sequences/history-scene'
  const select = (expected_revision, asset_id) => send(scene + '/objects/lin', { expected_revision, asset_id }, 'PUT')
  await select(1, 'object-browser-character')
  const canvas = await send(scene + '/canvases', { name: '林渡动态主图' })
  const endpoint = suffix => storyboardCanvasApi(studio + '/generation-canvases', canvas.id, suffix)
  const source = { canvas_id: canvas.id, card_id: 'ref', port_id: 'image', position: 0 }
  // 新版禁止新建角色动态卡，仅用退出前的公开接口制备存量样本。
  const { chapterDeliveryRuntime } = await import(process.env.S05A5_DYNAMIC_TREE + '/front/tests/browser-runtime.mjs')
  const old = await chapterDeliveryRuntime({ prefix: 's05b-history-', port: 31427, apiPort: 31527,
    env: { PORTRAIT_CUTOVER: 'resume', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' } })
  let receipt
  try {
    receipt = await send(endpoint().replace(studio, old.studio), { request_id: crypto.randomUUID(), expected_revision: 0,
      document: withFixedSource(canvas, { ...canvas.document, cards: [
        { id: 'ref', type: 'reference.character', name: '林渡', scene_object_source: { sequence_id: 'history-scene', object_id: 'lin' } },
        { id: 'consumer', type: 'model.image', model_id: 'story-image-model', config: { count: 1 },
          input_bindings: [{ id: 'portrait', input_port: 'image', source }],
          prompt: { segments: [{ id: 'p', kind: 'text', text: '林渡转身' }] } },
      ], edges: [{ id: 'link', source_card: 'ref', source_port: 'image', target_card: 'consumer', target_port: 'image' }],
      input_order: { consumer: { image: ['link'] } } }) }, 'PUT')
  } finally { await old.cleanup() }
  const snapshot = await read(endpoint())
  assert.equal(snapshot.revision, receipt.revision)
  assert.equal(snapshot.id, receipt.canvas_id)
  assert.deepEqual(snapshot.document.cards.find(card => card.id === 'ref').scene_object_source,
    { sequence_id: 'history-scene', object_id: 'lin' })
  const check = async file => {
    assert.deepEqual((await read(endpoint())).document, snapshot.document)
    assert.deepEqual(await read(target), saved)
    const result = await read(endpoint('/cards/consumer/compile'))
    assert.equal(result.can_run, !!file, JSON.stringify(result))
    if (file) assert.deepEqual(result.media.map(item => item.file_id), [file])
    else assert.ok(result.diagnostics.some(item => item.message.includes('重新选择') && item.target.source_card_id === 'ref'))
  }
  const view = await device({ viewport: { width: 1440, height: 900 } })
  const show = async file => {
    await check(file)
    await view.goto(origin + storyboardCanvasPath(canvas))
    await view.locator('[data-card-id="ref"]').press('Enter')
    const editor = view.locator('.generation-card-editor:visible')
    if (file) {
      const image = editor.getByRole('img', { name: '当前资源主图' })
      await image.evaluate(img => img.decode())
      assert.ok((await image.getAttribute('src')).includes(file))
    } else {
      await editor.getByText(/重新选择场次资源/).waitFor({ timeout: 4000 })
      assert.equal(await editor.getByRole('img', { name: '当前资源主图' }).count(), 0)
    }
    await view.screenshot({ path: output + '/' + (file || 'cleared') + '.png' })
  }
  await show('object-browser-image')
  const entities = studio + '/entities/'
  const createActor = name => send(entities + 'actor', { id: crypto.randomUUID(), project_id, name })
  const actor = await createActor('张晨')
  const replacement = await createActor('方海')
  const photos = entities + 'actor/' + actor.id + '/images'
  const portrait = await send(photos, { file_id: 'object-browser-image', view_angle: 'FRONT' })
  const alternate = await send(photos, { file_id: 'costume-image', view_angle: 'LEFT' })
  const character = entities + 'character/' + role
  await assignActor(send, character, actor.id)
  const checkCurrent = () => check('object-browser-image')
  await checkCurrent()
  const work = await device({ viewport: { width: 1440, height: 900 } })
  const click = name => work.getByRole('button', { name, exact: true }).click()
  await work.goto(origin + '/projects/' + project_id + '?tab=roles')
  await click('护士')
  await click('定妆照')
  await click('生成新套')
  await work.getByLabel('新套名称').fill('夜班')
  await click('保存并配置生成')
  await work.getByRole('button', { name: '移除参考：张晨' }).waitFor()
  await click('预览提示词')
  const prompt = await work.getByLabel('最终提示词').inputValue()
  const pending = work.waitForResponse(r => r.url().includes(role + '/looks/') && r.url().endsWith('/tasks'))
  await work.getByRole('button', { name: '生成', exact: true }).last().click()
  const accepted = await pending
  assert.ok(accepted.ok(), await accepted.text())
  const task = (await accepted.json()).data.task_id
  await work.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  const result = () => read(new URL(controls).origin + '/api/v1/film/tasks/' + task + '/result')
  const { look_basis: basis, status } = await result()
  assert.equal(status, 'succeeded')
  assert.equal(basis.execution_prompt, prompt)
  assert.deepEqual(basis.references.map(row => row.file_id), [portrait.file_id])
  await work.screenshot({ path: output + '/accepted.png' })
  await send(photos + '/' + alternate.id, { is_primary: true, expected_choice: {
    file_id: alternate.file_id, view_angle: 'LEFT', primary: portrait.id,
  } }, 'PATCH')
  assert.equal((await read(photos)).items.find(row => row.is_primary).id, alternate.id)
  await checkCurrent()
  await assignActor(send, character, replacement.id)
  assert.equal((await read(character)).default_actor_id, replacement.id)
  await checkCurrent()
  const current = async () => (await read(url)).find(row => row.id === second.look_id)
  await send(url + '/preferred', { look_id: other.id, expected_look_id: second.look_id }, 'PUT')
  assert.equal((await read(url)).find(row => row.preferred).id, other.id)
  await checkCurrent()
  await selectImage(send, base, third.id, 'primary')
  assert.equal((await current()).images.find(row => row.is_primary).id, third.id)
  await checkCurrent()
  await selectImage(send, base, third.id, 'view-default')
  assert.equal((await current()).images.find(row => row.is_view_default).id, third.id)
  await checkCurrent()
  await send(base + '/uploads', { images: [await add('purple')] })
  assert.equal((await current()).images.filter(row => row.view_angle === 'RIGHT').length, 4)
  assert.deepEqual((await current()).images.find(row => row.id === second.id), { ...second, is_primary: false, is_view_default: false })
  await checkCurrent()
  await button('返回画布列表').click()
  await button(saved.name).click()
  await button(/选用定妆照.*#1 护士/).first().click()
  // 同角度追加后序号可能变化，按原文件定位并核实选中的成员。
  const chosen = page.locator('figure').filter({ has: page.locator('img[src*="' + second.file_id + '"]') }).getByRole('radio')
  await chosen.waitFor()
  assert.ok(await chosen.isChecked())
  assert.equal(await chosen.inputValue(), String(second.id))
  await capture('fixed')
  await select(2, 'costume-character')
  await show('costume-image')
  await select(3, null)
  await show(null)
  await view.setViewportSize({ width: 390, height: 844 })
  await view.getByText(/重新选择场次资源/).first().waitFor()
  await view.screenshot({ path: output + '/narrow.png' })
  assert.deepEqual((await result()).look_basis, basis)
  const after = await send(controls)
  for (const key of ['calls', 'analysis_calls', 'direction_calls']) assert.deepEqual(after[key], before[key])
  assert.equal(after.media_calls.length, before.media_calls.length + 1)
  const { body } = after.media_calls.at(-1)
  assert.equal(body.prompt, prompt)
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'),
    await (await page.request.get(studio + '/files/' + portrait.file_id + '/download')).body())
  process.stdout.write(JSON.stringify({ plan: saved.id, role, task, canvas: canvas.id, fixed: second.id, file: second.file_id }) + '\n')
}
