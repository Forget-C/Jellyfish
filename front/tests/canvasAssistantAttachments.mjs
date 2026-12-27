import assert from 'node:assert/strict'
import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath } from './storyboard-canvas-fixture.mjs'

export async function checkPendingAttachments({ page, canvas, api, browserBase, png, observed }) {
  const studio = api + '/api/v1/studio'
  const base = studio + '/generation-canvases'
  const scene = await createStoryboardCanvas(base, '分镜对话参考')
  const writes = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
  })

  for (const current of [canvas, scene]) {
    const project = current.project_id
    if (project) {
      const form = new FormData()
      form.append('file', new Blob([png], { type: 'image/png' }), '文件库参考.png')
      form.append('project_id', scene.project_id)
      assert.ok((await fetch(studio + '/files/upload', { method: 'POST', body: form })).ok)
    }
    const query = project ? '&project_id=' + project : ''
    const session = studio + '/chat/sessions/canvas/' + current.id
    const documentUrl = project ? storyboardCanvasApi(base, current.id) : base + '/' + current.id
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
    const showMenu = () => process.env.CANVAS_ASSISTANT_ATTACHMENT_ONLY === 'keyboard'
      ? add.press('Enter') : add.click()
    await showMenu()
    const choosing = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: '上传素材' }).click()
    await (await choosing).setFiles({ name: '本地参考.png', mimeType: 'image/png', buffer: png })
    const local = panel.getByRole('button', { name: '移除 本地参考', exact: true })
    await local.waitFor()
    await check(['本地参考'])
    const picker = page.getByRole('dialog', { name: '选择对话参考素材' })
    const library = picker.getByRole('button', { name: '文件库参考', exact: true })
    const browse = async () => {
      await showMenu()
      await page.getByRole('menuitem', { name: '选择参考素材' }).click()
      await library.waitFor()
    }
    await browse()
    await picker.getByRole('button', { name: /^(Close|关闭)$/ }).click()
    await picker.waitFor({ state: 'hidden' })
    await check(['本地参考'])
    await browse()
    await library.click()
    await picker.waitFor({ state: 'hidden' })
    const added = panel.getByRole('button', { name: '移除 文件库参考', exact: true })
    await added.waitFor()
    await check(['本地参考', '文件库参考'])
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
