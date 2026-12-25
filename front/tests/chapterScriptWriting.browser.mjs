import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-script-writing-', port: 16743, apiPort: 17743, env: {},
})
try {
  const page = await device({ permissions: ['clipboard-read', 'clipboard-write'] })
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const raw = '旧桥落雨。'
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '雨夜', raw })
  const path = studio + '/chapters/' + id
  const writes = []
  page.on('request', req => {
    if (req.url().includes('/api/') && req.method() !== 'GET') writes.push([req.method(), req.url()])
  })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const action = field('动作')
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const see = text => page.getByText(text, { exact: true }).waitFor({ timeout: 3000 })
  await click('剧本')
  await click('手动编写')
  await click('继续手写')
  await click('插入空场')
  await click('添加动作')
  await action.fill(raw)
  await see('本机已暂存 · 剧本')
  await click('返回')
  await click(/雨夜 · 编辑章节/)
  assert.equal(await action.inputValue(), raw)
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key.startsWith('jellyfish:chapter:')) throw new DOMException('Full', 'QuotaExceededError')
      return original.call(this, key, value)
    }
  })
  await action.fill('林渡撑伞。')
  await see('可能无法恢复 · 剧本')
  await click('返回')
  await click('取消，继续编辑')
  await action.fill('林渡收伞。')
  await click('复制当前文字')
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes('林渡收伞。'))
  await click('保存')
  await see('当前正式剧本')
  await page.reload()
  assert.equal(await action.inputValue(), '林渡收伞。')
  const endpoint = origin + '/api/v1/studio/chapters/' + id
  const whileSaving = async (button, edit, status = 200) => {
    // Only delay delivery of the real PATCH result.
    const received = Promise.withResolvers()
    const release = Promise.withResolvers()
    const delivered = page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'PATCH')
    await page.route(endpoint, async route => {
      if (route.request().method() !== 'PATCH') return route.continue()
      const response = await route.fetch()
      received.resolve(response.status())
      await release.promise
      await route.fulfill({ response })
    })
    try {
      await click(button)
      await see('保存中')
      assert.equal(await received.promise, status)
      await edit()
    } finally {
      release.resolve()
      await delivered
      await page.unroute(endpoint)
    }
    await page.getByText('保存中', { exact: true }).waitFor({ state: 'hidden' })
  }
  await action.fill('江涛走来。')
  await whileSaving('保存', async () => {
    assert.equal(await action.isEditable(), true)
    await action.fill('林渡收伞。')
  })
  await see('本机已暂存 · 剧本')
  await page.reload()
  assert.equal(await action.inputValue(), '林渡收伞。')
  assert.equal((await send(path)).structured_script.scenes[0].items[0].text, '江涛走来。')
  const other = await device()
  await other.goto(url)
  await other.getByRole('button', { name: /雨夜 · 编辑章节/ }).click()
  await other.getByRole('button', { name: '剧本', exact: true }).click()
  const otherAction = other.getByRole('textbox', { name: '动作', exact: true })
  assert.equal(await otherAction.inputValue(), '江涛走来。')
  await page.bringToFront()
  await click('编辑原文')
  await field('章节原文').fill('小雨。')
  await whileSaving('只保存剧本', () => field('章节原文').fill('大雨。'))
  await see('本机已暂存 · 原文与理解')
  await click('剧本')
  await see('当前正式剧本')
  await action.fill('林渡避雨。')
  await whileSaving('只保存原文与理解', () => action.fill('林渡跑开。'))
  await see('本机已暂存 · 剧本')
  await page.reload()
  assert.equal(await action.inputValue(), '林渡跑开。')
  const formal = await send(path)
  assert.equal(formal.raw_text, '大雨。')
  assert.equal(formal.structured_script.scenes[0].items[0].text, '林渡收伞。')
  await other.reload()
  await otherAction.fill('江涛收伞。')
  await other.getByRole('button', { name: '保存', exact: true }).click()
  await other.getByText('章节已保存').waitFor()
  await page.bringToFront()
  await whileSaving('保存', () => action.fill('林渡躲到桥下。'), 409)
  await see('保存失败')
  await see('他处已更新 · 待核对')
  assert.equal(await action.inputValue(), '林渡躲到桥下。')
  assert.equal((await send(path)).structured_script.scenes[0].items[0].text, '江涛收伞。')
  await page.reload()
  await see('他处已更新 · 待核对')
  assert.equal(await action.inputValue(), '林渡躲到桥下。')
  assert.deepEqual(writes, Array(5).fill(['PATCH', endpoint]))
  console.log('章', id)
} finally {
  await cleanup()
}
