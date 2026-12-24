import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's02d-event-access-', port: 19244, apiPort: 18244,
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate: '她在雨里走过长桥。' } }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const canvas = await send(studio + '/generation-canvases', { name: '自由画布' })
  const experiment = await send(studio + '/experiment-sessions', { lab_type: 'chat', title: '私人会话' })
  const canvasPath = '/api/v1/studio/chat/sessions/canvas/' + canvas.id + '/events'
  const labPath = '/api/v1/studio/chat/sessions/chat/' + experiment.id + '/events'
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await send(controls, { pause_worker: true })
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await page.getByRole('textbox', { name: '章节名称' }).fill('长桥')
  await page.getByRole('textbox', { name: '最初创意' }).fill('独自过桥，寻访旧友。')
  const accepted = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '生成候选稿', exact: true }).click()
  const id = (await (await accepted).json()).data.task_id
  const taskPath = '/api/v1/film/tasks/' + id + '/events'
  const runtimePath = '/api/v1/studio/generation-canvases/' + canvas.id + '/events'
  const paths = [canvasPath, labPath, taskPath, runtimePath]
  await page.evaluate(async paths => {
    window.feeds = await Promise.all(paths.map(async path => {
      const response = await fetch(path)
      if (!response.ok) throw new Error(path + ' ' + response.status)
      const feed = { closed: false, text: '' }
      void response.text().then(text => Object.assign(feed, { text, closed: true }))
      return feed
    }))
  }, paths)
  await send(controls, { subject: ['default', 'reader'] })
  await page.waitForFunction(() => window.feeds.every(feed => feed.closed), null, { timeout: 4000 })
  const frames = await page.evaluate(() => window.feeds.map(feed => feed.text))
  for (const frame of frames) assert.match(frame, /: access-denied\n\n$/)
  for (const path of paths) {
    const denied = await page.request.get(origin + path, { headers: { 'Last-Event-ID': '1' }, timeout: 3000 })
    assert.equal(denied.status(), 404)
  }
  await send(controls, { subject: ['default', 'admin'], pause_worker: false })
  await page.getByRole('textbox', { name: '候选稿' }).waitFor()
  const replay = await page.request.get(origin + taskPath + '?cursor=1')
  assert.equal(replay.status(), 200)
  assert.match(await replay.text(), /event: /)
  assert.equal((await send(controls)).source_calls.length, 1)
  // The actual assistant and lab observers must not treat a refusal as a network outage.
  for (const [path, route] of [[canvasPath, '/canvases/' + canvas.id], [labPath, '/lab?session=' + experiment.id]]) {
    const tab = await device()
    const requests = []
    tab.on('request', request => {
      if (new URL(request.url()).pathname === path) requests.push(request)
    })
    const connected = tab.waitForRequest(request => new URL(request.url()).pathname === path)
    await tab.goto(origin + route)
    if (path === canvasPath) await tab.getByRole('button', { name: '打开画布助手', exact: true }).click()
    await connected
    await tab.waitForTimeout(800)
    const count = requests.length
    await send(controls, { subject: ['default', 'reader'] })
    await tab.waitForTimeout(2500)
    assert.equal(requests.length, count, 'denied streams must not reconnect')
    await tab.close()
    await send(controls, { subject: ['default', 'admin'] })
  }
} finally {
  await cleanup()
}
