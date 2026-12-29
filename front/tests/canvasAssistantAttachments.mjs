import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath } from './storyboard-canvas-fixture.mjs'

export async function checkPendingAttachments({ page, canvas, api, browserBase, png, observed, libraryId, delivery }) {
  const studio = api + '/api/v1/studio'
  const base = studio + '/generation-canvases'
  const scene = await createStoryboardCanvas(base, '分镜对话参考')
  const localPng = delivery ? Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGNkYPjPQAgwEVQxqmgAggAAzeIBF5UyoZcAAAAASUVORK5CYII=', 'base64') : png
  const writes = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
  })

  for (const current of [canvas, scene]) {
    if (delivery) observed.length = 0
    const project = current.project_id
    if (project) {
      const form = new FormData()
      form.append('file', new Blob([png], { type: 'image/png' }), '文件库参考.png')
      form.append('project_id', scene.project_id)
      const file = await fetch(studio + '/files/upload', { method: 'POST', body: form })
      assert.ok(file.ok)
      libraryId = (await file.json()).data.id
    }
    const query = project ? '&project_id=' + project : ''
    const session = studio + '/chat/sessions/canvas/' + current.id
    const documentUrl = project ? storyboardCanvasApi(base, current.id) : base + '/' + current.id
    if (delivery) {
      const document = { ...current.document, cards: [...current.document.cards,
        { id: 'consumer', type: 'model.video', model_id: 'original-video-generator' }] }
      const saved = await fetch(documentUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: 'consumer', expected_revision: current.revision, document }) })
      assert.ok(saved.ok, await saved.clone().text())
      current.document = (await (await fetch(documentUrl)).json()).data.document
    }
    const panel = page.getByRole('complementary', { name: '画布助手' })
    const open = async () => {
      const ready = page.waitForResponse(r => r.url().includes('/' + current.id + '/snapshot') && r.ok())
      await page.getByRole('button', { name: '打开画布助手', exact: true }).click()
      await ready
    }
    await page.goto(browserBase + (project ? storyboardCanvasPath(current) : '/canvases/' + current.id))
    await open()
    writes.length = 0
    const check = async names => {
      const buttons = panel.getByRole('button', { name: /^移除 / })
      assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))),
        names.map(name => '移除 ' + name))
      const snapshot = await (await fetch(session + '/snapshot?page=1' + query)).json()
      assert.deepEqual(snapshot.data.history.turns, [])
      const events = await fetch(session + '/events?after=0&follow=false' + query)
      assert.ok(events.ok)
      assert.doesNotMatch(await events.text(), /^data:/m)
      assert.deepEqual((await (await fetch(documentUrl)).json()).data.document, current.document)
      assert.deepEqual(writes, ['/api/v1/studio/files/upload'])
      assert.equal(observed.length, 0)
      console.log(current.id, names, snapshot.data.cursor, writes)
    }
    const add = panel.getByRole('button', { name: '添加素材或引用', exact: true })
    const showMenu = () => ['delivery', 'keyboard'].includes(process.env.CANVAS_ASSISTANT_ATTACHMENT_ONLY)
      ? add.press('Enter') : add.click()
    await showMenu()
    const choosing = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: '上传素材' }).click()
    const upload = page.waitForResponse(r => r.url().endsWith('/files/upload') && r.ok())
    await (await choosing).setFiles({ name: '本地参考.png', mimeType: 'image/png', buffer: localPng })
    const localId = (await (await upload).json()).data.id
    const local = panel.getByRole('button', { name: '移除 本地参考', exact: true })
    await local.waitFor()
    await check(['本地参考'])
    const picker = page.getByRole('dialog', { name: '选择对话参考素材' })
    const library = picker.getByRole('button', { name: '文件库参考', exact: true })
    const keyboard = process.env.CANVAS_ASSISTANT_ATTACHMENT_ONLY === 'delivery'
    const cancel = async () => {
      if (keyboard) await page.keyboard.press('Escape')
      else await picker.getByRole('button', { name: /^(Close|关闭)$/ }).click()
      await picker.waitFor({ state: 'hidden' })
      if (delivery) await add.and(page.locator(':focus')).waitFor()
    }
    const browse = async () => {
      await showMenu()
      const item = page.getByRole('menuitem', { name: '选择参考素材' })
      if (keyboard) {
        await item.waitFor()
        await page.keyboard.press('Tab')
        await page.keyboard.press('Home')
        await page.getByRole('menuitem', { name: '引用卡片' }).and(page.locator(':focus')).waitFor()
        await page.keyboard.press('ArrowDown')
        await page.getByRole('menuitem', { name: '上传素材' }).and(page.locator(':focus')).waitFor()
        await page.keyboard.press('ArrowDown')
        await item.and(page.locator(':focus')).waitFor()
        await page.keyboard.press('Enter')
      } else await item.click()
      await library.waitFor()
    }
    await browse()
    await cancel()
    await check(['本地参考'])
    await browse()
    if (keyboard) await library.press('Enter')
    else await library.click()
    await picker.waitFor({ state: 'hidden' })
    const added = panel.getByRole('button', { name: '移除 文件库参考', exact: true })
    await added.waitFor()
    await check(['本地参考', '文件库参考'])
    if (delivery) {
      const history = panel.getByRole('log')
      const toggleReview = async name => {
        await showMenu()
        await page.getByRole('menuitem', { name, exact: true }).click()
      }
      const send = async (text, images, allowed = []) => {
        const command = page.waitForRequest(request => request.method() === 'POST'
          && new URL(request.url()).pathname === new URL(session).pathname + '/turns')
        const before = observed.length
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
        await panel.getByRole('button', { name: '发送消息' }).click()
        assert.deepEqual((await command).postDataJSON().review_attachment_file_ids, allowed)
        await history.getByText('已核对本轮素材', { exact: true }).nth(before).waitFor()
        await panel.getByRole('button', { name: '发送消息' }).waitFor()
        assert.equal(observed.length, before + 1)
        const blocks = observed.at(-1).flatMap(message => message.content)
        assert.deepEqual(blocks.filter(item => item?.type === 'image_url').map(item => item.image_url.url),
          images.map(bytes => 'data:image/png;base64,' + bytes.toString('base64')))
        assert.ok(JSON.stringify(blocks).includes(text))
        const snapshot = (await (await fetch(session + '/snapshot?page=1' + query)).json()).data
        const events = await fetch(session + '/events?after=0&follow=false' + query)
        assert.ok(events.ok)
        assert.ok((await events.text()).includes(text))
        assert.deepEqual((await (await fetch(documentUrl)).json()).data.document, current.document)
        console.log(current.id, snapshot.cursor, text, observed.length)
        return snapshot.history.turns.find(turn => turn.text === text)
      }
      await toggleReview('允许专项审看 1 · 本地参考')
      await toggleReview('允许专项审看 2 · 文件库参考')
      await toggleReview('撤销专项审看 2 · 文件库参考')
      const compared = await send('只用于对话，依次比较本地参考和文件库参考', [localPng, png], [localId])
      assert.deepEqual(compared.attachments.map(item => [item.file_id, item.observation]),
        [[localId, 'image'], [libraryId, 'image']])
      await page.reload()
      await open()
      await history.getByRole('link', { name: '本地参考' }).waitFor()
      await history.getByRole('link', { name: '文件库参考' }).waitFor()
      assert.equal(await history.getByText('已读取图片', { exact: true }).count(), 2)
      await browse()
      await cancel()
      await send('取消选择后仅讨论文字', [])
      await browse()
      await picker.getByRole('button', { name: '本地参考', exact: true }).click()
      await local.waitFor()
      await browse()
      if (keyboard) await library.press('Enter')
      else await library.click()
      await added.waitFor()
      await toggleReview('允许专项审看 1 · 本地参考')
      await local.click()
      await local.waitFor({ state: 'hidden' })
      const remaining = await send('仅查看剩余的文件库参考', [png])
      assert.deepEqual(remaining.attachments.map(item => item.file_id), [libraryId])
      assert.ok(!JSON.stringify(observed.at(-1)).includes(localId))
      assert.equal(observed.length, 3)
      const duplicate = new FormData()
      duplicate.append('file', new Blob([localPng], { type: 'image/png' }), '文件库参考.png')
      if (project) duplicate.append('project_id', project)
      const other = await fetch(studio + '/files/upload', { method: 'POST', body: duplicate })
      assert.ok(other.ok)
      const otherId = (await other.json()).data.id
      assert.equal(new Set([libraryId, localId, otherId]).size, 3)
      current.document = await checkAdoption(page, documentUrl, current, libraryId, otherId)
      assert.equal(observed.length, 3)
      await open()
      await showMenu()
      await page.getByRole('menuitem', { name: '选择参考素材' }).click()
      await picker.getByRole('button', { name: '本地参考', exact: true }).click()
      await local.waitFor()
      await panel.getByRole('button', { name: '重置对话', exact: true }).click()
      const confirmation = page.getByRole('dialog', { name: /永久清除对话/ })
      await confirmation.getByRole('button', { name: '永久清除对话', exact: true }).click()
      await confirmation.waitFor({ state: 'hidden' })
      await local.waitFor({ state: 'hidden' })
      await history.getByRole('link', { name: '文件库参考' }).first().waitFor({ state: 'hidden' })
      observed.length = 0
      await send('仅核对重置后的文字，不再使用旧素材', [])
      assert.equal(observed.length, 1)
      continue
    }
    await local.click()
    await local.waitFor({ state: 'hidden' })
    await check(['文件库参考'])
    await added.click()
    await added.waitFor({ state: 'hidden' })
    await check([])
    await page.reload()
    await open()
    await check([])
  }
}

// 公开保存只建立候选，实际采用在视频卡详情内完成。
async function checkAdoption(page, documentUrl, current, libraryId, otherId) {
  const read = async () => (await (await fetch(documentUrl)).json()).data
  const { revision, document } = await read()
  document.cards.push({ id: 'other', type: 'content.image', file_id: otherId },
    { id: 'reference', type: 'content.image', file_id: libraryId },
    { id: 'untouched', type: 'model.video', model_id: 'original-video-generator' })
  for (const source_card of ['other', 'reference']) {
    document.edges.push({ id: source_card, source_card, source_port: 'image',
      target_card: 'consumer', target_port: 'reference_image' })
  }
  document.input_order.consumer = { reference_image: ['other', 'reference'] }
  const result = await fetch(documentUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'add-reference', expected_revision: revision, document }) })
  assert.ok(result.ok, await result.clone().text())
  await page.reload()
  await page.locator('[data-card-id="untouched"] > header').first().click()
  const detail = await openCanvasCard(page, 'consumer')
  const inputs = detail.getByRole('region', { name: '视频实际输入' })
  const adopt = inputs.getByRole('button', { name: '采用 @图片2 为首帧', exact: true })
  await adopt.waitFor()
  const added = (await read()).document
  const consumer = doc => doc.cards.find(card => card.id === 'consumer')
  assert.deepEqual(consumer(added), consumer(current.document))
  const save = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(current.id))
  await adopt.click()
  assert.ok((await save).ok())
  await page.reload()
  await page.locator('[data-card-id="consumer"]').waitFor()
  const adopted = (await read()).document
  const source = { canvas_id: current.id, card_id: 'reference', port_id: 'image', position: 0 }
  assert.deepEqual(consumer(adopted).input_bindings.map(b => [b.input_port, b.source]), [['first_frame', source]])
  assert.deepEqual(adopted.cards.filter(card => card.id !== 'consumer'), added.cards.filter(card => card.id !== 'consumer'))
  assert.equal(adopted.cards.find(card => card.id === 'reference').file_id, libraryId)
  assert.deepEqual(adopted.input_order, added.input_order)
  console.log(current.id, libraryId, otherId, consumer(adopted).input_bindings)
  return adopted
}
