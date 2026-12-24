import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-storage-', port: 16108, apiPort: 17108, env: {},
})
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const chapters = studio + '/chapters'
  const ids = []
  for (const title of ['旧桥', '灯塔']) {
    const { id } = await send(chapters, { id: crypto.randomUUID(), project_id: 'canvas-project',
      title, index: ids.length, raw_text: '正式' + title, condensed_text: '精简' + title })
    ids.push(chapters + '/' + id)
  }
  const snapshot = () => Promise.all([send(chapters + '?project_id=canvas-project'), ...ids.flatMap(path => [send(path), send(path + '/history')])])
  const before = await snapshot()
  const writes = []
  context.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url())
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const edit = title => button(new RegExp(title + ' · 编辑章节')).click()
  const start = () => button(/新建章节/).click()
  const raw = field('章节原文')
  await page.goto(url)
  const leave = async () => {
    await button('返回').click()
    await raw.waitFor({ state: 'hidden', timeout: 3000 })
  }
  await edit('旧桥')
  await raw.selectText()
  await leave()
  await edit('旧桥')
  await raw.fill('旧桥暂存')
  await button('故事理解').click()
  await button('编辑原文').click()
  await leave()
  await edit('旧桥')
  assert.equal(await raw.inputValue(), '旧桥暂存')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const fail = mode => page.evaluate(mode => {
    window.storageMode = mode
  }, mode)
  await page.evaluate(() => {
    for (const method of ['setItem', 'removeItem', 'getItem']) {
      const original = Storage.prototype[method]
      Storage.prototype[method] = function (key, ...args) {
        if (this === localStorage && key.startsWith('jellyfish:chapter:')) {
          if (window.storageMode === 'blocked') throw new DOMException('Denied', 'SecurityError')
          if (window.storageMode === 'full' && method === 'setItem') throw new DOMException('Full', 'QuotaExceededError')
          if (window.storageMode === 'cleanup' && method === 'removeItem') throw new DOMException('Denied', 'SecurityError')
        }
        return original.call(this, key, ...args)
      }
    }
  })
  const verifyFailure = async text => {
    await fail('full')
    await raw.fill(text)
    await page.getByText(/空间不足.*上一份暂存仍可恢复/).waitFor({ timeout: 2000 })
    await button('复制当前文字').click()
    assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes(text))
    await button('返回').click()
    await button('取消，继续编辑').click()
    assert.equal(await raw.inputValue(), text)
    await fail('cleanup')
    await button('放弃草稿').click()
    await button('放弃修改并继续').click()
    const cleanupError = page.getByText('未能清除浏览器暂存', { exact: true })
    await cleanupError.waitFor({ timeout: 2000 })
    await button('取消，继续编辑').click()
    assert.equal(await raw.inputValue(), text)
    await fail('')
    await button('放弃草稿').click()
    await button('放弃修改并继续').click()
    await raw.waitFor({ state: 'hidden' })
    // 下一次新建稿清理失败应有自己的提示，不能命中上一章尚未消失的通知。
    await cleanupError.waitFor({ state: 'hidden' })
  }
  await leave()
  await edit('灯塔')
  await raw.fill('灯塔独立稿')
  await leave()
  await edit('旧桥')
  await verifyFailure('旧桥未保护')
  await edit('旧桥')
  assert.equal(await raw.inputValue(), '正式旧桥')
  await leave()
  for (const text of ['甲稿', '乙稿']) {
    await start()
    await field('章节名称').fill('同名')
    await raw.fill(text)
    if (text === '甲稿') await leave()
    else await verifyFailure('乙稿未保护')
  }
  await start()
  await button('续写 · 同名').click()
  assert.equal(await raw.inputValue(), '甲稿')
  await leave()
  await edit('灯塔')
  assert.equal(await raw.inputValue(), '灯塔独立稿')
  await leave()
  // 本机决定理由损坏时，仍能找回同稿的独立文字。
  await page.evaluate(id => {
    const key = Object.keys(localStorage).find(key => key.startsWith('jellyfish:chapter:') && key.endsWith(':edit:' + id))
    const draft = JSON.parse(localStorage.getItem(key))
    localStorage.setItem(key, JSON.stringify({ ...draft, reasons: [['旧依据', null]] }))
  }, ids[1].split('/').pop())
  await edit('灯塔')
  assert.equal(await raw.inputValue(), '灯塔独立稿')
  assert.equal(await page.getByText('未采用的决定理由', { exact: true }).count(), 0)
  await raw.fill('待损坏')
  await leave()
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('jellyfish:chapter:')) localStorage.setItem(key, '{')
    }
  })
  await start()
  await page.getByText(/新建稿暂存损坏/).waitFor({ timeout: 2000 })
  await leave()
  await edit('灯塔')
  assert.equal(await raw.inputValue(), '正式灯塔')
  await page.getByText(/本章暂存损坏/).waitFor()
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(writes, [])
  await send(ids[0], { raw_text: '他处更新' }, 'PATCH')
  await leave()
  await edit('旧桥')
  await raw.fill('旧桥修改')
  await send(ids[0], { raw_text: '再次更新' }, 'PATCH')
  await button('保存').click()
  await button('保留本地修改').waitFor()
  await button('返回').click()
  await page.getByText(/请先核对差异/).waitFor()
  await button('取消，继续编辑').click()
  assert.equal(await raw.inputValue(), '旧桥修改')
  await button('返回').click()
  await button('暂时离开').click()
  await edit('灯塔')
  await fail('blocked')
  await raw.fill('不可暂存仍可保存')
  await page.getByText(/浏览器暂存不可用/).waitFor()
  const saved = page.waitForResponse(r => r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saved).ok())
  await page.getByText('章节已保存', { exact: true }).waitFor()
  assert.equal((await send(ids[1])).raw_text, '不可暂存仍可保存')
  await leave()
  await start()
  await field('章节名称').fill('存储受限')
  await raw.fill('不可暂存仍可创建')
  await page.getByText(/浏览器暂存不可用/).waitFor()
  const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/chapters'))
  await button('创建并继续').click()
  const result = await created
  assert.ok(result.ok(), await result.text())
  assert.equal((await send(chapters + '/' + (await result.json()).data.id)).raw_text, '不可暂存仍可创建')
} finally {
  await cleanup()
}
