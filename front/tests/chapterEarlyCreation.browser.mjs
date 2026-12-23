import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'early-creation-', port: 16106, apiPort: 17106, env: {},
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const project = 'canvas-project'
  const url = origin + '/projects/' + project + '?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const textbox = name => page.getByRole('textbox', { name, exact: true })
  const choose = name => page.getByRole('radio', { name }).check()
  const start = () => page.getByRole('button', { name: /新建章节/ }).click()
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url())
  })
  for (const [title, body, creative] of [
    ['手写稿', '桥上有人。', true],
    ['已有短稿', '灯灭了。', false],
    ['仅标题', '', false],
  ]) {
    const compact = title === '已有短稿'
    await page.setViewportSize({ width: compact ? 390 : 1440, height: 844 })
    await page.goto(url)
    await start()
    const mode = creative ? '从创意开始' : '已有章节内容'
    await choose(mode)
    await textbox('章节名称').fill(title)
    if (creative) await textbox('最初创意').fill('雨夜')
    await textbox('章节原文').fill(body)
    await choose(creative ? '已有章节内容' : '从创意开始')
    assert.equal(await textbox('章节原文').inputValue(), body)
    await choose(mode)
    await button('原文理解').click()
    await page.reload()
    await start()
    await button('续写 · ' + title).click()
    await textbox('章节名称').waitFor()
    assert.equal(await button('原文理解').getAttribute('aria-pressed'), 'true')
    if (compact) assert.equal(await button('结果').getAttribute('aria-pressed'), 'true')
    await button('编辑原文').click()
    assert.equal(await textbox('章节原文').inputValue(), body)
    if (creative) {
      await choose('已有章节内容')
      await button('创建并继续').click()
      await page.getByText(/创建后会清除本机创意/).waitFor()
      await button('返回编辑').click()
      await choose(mode)
      assert.equal(await textbox('最初创意').inputValue(), '雨夜')
      assert.equal(await textbox('章节原文').inputValue(), body)
    }
    if (body) await button('原文理解').click()
    if (compact) await button('原文').click()
    assert.equal(await textbox('章节名称').inputValue(), title)
    assert.equal(await textbox('章节原文').inputValue(), body)
    assert.deepEqual(writes, [])
    const result = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
    await button('创建并继续').click()
    if (creative) {
      const dialog = page.getByRole('dialog', { name: '确认创建' })
      await dialog.getByText(title, { exact: true }).waitFor()
      await dialog.getByText(body, { exact: true }).waitFor()
      await button('确认创建').click()
    }
    const chapter = (await (await result).json()).data
    assert.equal(chapter.project_id, project)
    assert.equal(chapter.title, title)
    assert.equal(chapter.raw_text, body)
    assert.equal((await send(studio + '/chapters/' + chapter.id + '/history')).length, 1)
    await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
    await page.goto(url)
    await button(new RegExp(title + ' · 编辑章节')).click()
    assert.equal(await textbox('章节原文').inputValue(), body)
    assert.equal(await textbox('章节原文').isEditable(), true)
    assert.equal(await textbox('最初创意').count(), 0)
    await page.goto(url)
    await page.getByRole('row').filter({ hasText: title }).getByRole('button', { name: '画布', exact: true }).click()
    await page.getByText('画布 · ' + title).waitFor()
    assert.equal(writes.length, 1)
    writes.length = 0
  }
} finally {
  await cleanup()
}
