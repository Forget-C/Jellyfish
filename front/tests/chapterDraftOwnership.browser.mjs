import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 通过真实编辑抽屉观察恢复与保存。只在隔离服务切换身份，不替换业务响应。
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-owner-', port: 19255, apiPort: 18255, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const start = () => button(/新建章节/).click()
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  await page.addInitScript(() => {
    window.privateAccess = []
    for (const method of ['getItem', 'setItem', 'removeItem']) {
      const original = Storage.prototype[method]
      Storage.prototype[method] = function (key, ...args) {
        if (key.startsWith('jellyfish:chapter:')) window.privateAccess.push(method)
        return original.call(this, key, ...args)
      }
    }
  })
  const enter = async subject => {
    await send(controls, { subject })
    const current = page.waitForResponse(r => r.url().endsWith('/users/me'))
    await page.goto(url)
    assert.equal((await current).status(), subject ? 200 : 503)
    if (subject?.[0] === 'default') await start()
    else await page.getByRole('button', { name: '返回项目列表' }).waitFor()
  }
  await enter(['default', 'admin'])
  await raw.fill('私稿')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await enter(null)
  assert.equal(await button(/新建章节/).count(), 0)
  assert.deepEqual(await page.evaluate(() => window.privateAccess), [])
  assert.equal(await raw.count(), 0)
  const drafts = button(/续写 ·/)
  for (const subject of [['default', 'other'], ['other', 'admin']]) {
    await enter(subject)
    if (subject[0] === 'default') await raw.waitFor()
    else assert.equal(await raw.count(), 0)
    assert.equal(await drafts.count(), 0)
    assert.deepEqual(await page.evaluate(() => window.privateAccess.filter(m => m !== 'getItem')), [])
  }
  await enter(['default', 'admin'])
  await button('续写 · 私稿').click()
  assert.equal(await raw.inputValue(), '私稿')
  await page.context().setOffline(true)
  await raw.fill('离线保留')
  await page.context().setOffline(false)
  await enter(['default', 'admin'])
  await button('续写 · 离线保留').waitFor()
  // 将有效内容原样放到另一个真实稿件的键下，不能恢复错属摘要。
  await raw.fill('另一稿')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await page.evaluate(() => {
    const records = Object.entries(localStorage).filter(([key]) => key.startsWith('jellyfish:chapter:'))
    if (records.length !== 2) throw new Error('每份稿应只有一个最新版本')
    const first = records.find(([, value]) => value.includes('离线保留'))
    const second = records.find(([, value]) => value.includes('另一稿'))
    localStorage.setItem(first[0], second[1])
  })
  await enter(['default', 'admin'])
  await page.getByText(/新建稿暂存损坏/).waitFor()
  assert.equal(await drafts.count(), 1)
  await button('续写 · 另一稿').click()
  assert.equal(await raw.inputValue(), '另一稿')
} finally {
  await cleanup()
}
