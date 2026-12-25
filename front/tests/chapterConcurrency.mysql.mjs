import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// 每次提供空的隔离 MySQL 库。该旅程与默认 SQLite 浏览器套件分开运行。
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
const { studio, origin, output, browser, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-concurrency-', port: 4968, apiPort: 8968,
  env: { CANVAS_BROWSER_ANALYSIS_GATE: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({
    classifications: [{ excerpt: '林渡走来。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }] }],
  }) },
})
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const first = await context.newPage()
  const next = await context.newPage()
  const remote = await device()
  const send = async (url, method = 'GET', data) => {
    const response = await context.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const chapters = studio + '/chapters'
  const create = { id: crypto.randomUUID(), project_id: 'canvas-project', request_id: crypto.randomUUID(),
    index: 1, title: '初稿', raw_text: '访客入场。', source_identities: [
      { id: 'visitor', name: '访客', source: 'manual', start: 0, end: 2, excerpt: '访客', mentioned_only: true },
    ] }
  const chapter = chapters + '/' + create.id
  const history = () => send(chapter + '/history')
  const receipt = data => send(chapter + '/receipts/' + data.request_id)
  const original = await send(chapters, 'POST', create)
  assert.deepEqual(await receipt(create), original)
  const url = origin + '/projects/canvas-project?tab=chapters&edit=' + create.id
  const raw = page => page.getByRole('textbox', { name: '章节原文', exact: true })
  const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
  await first.goto(url)
  await raw(first).fill('访客离场。')
  await next.goto(url)
  await next.getByRole('button', { name: '接管编辑' }).waitFor()
  await remote.goto(url)
  assert.equal(await raw(remote).inputValue(), create.raw_text)
  assert.equal((await send(chapter)).basis_version, original.basis_version)
  assert.equal((await history()).length, 1)

  const received = Promise.withResolvers()
  const release = Promise.withResolvers()
  await first.route('**/chapters/' + create.id, async route => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const response = await route.fetch()
    received.resolve([route.request().postDataJSON(), response])
    await release.promise
    await route.fulfill({ response })
  })
  await click(first, '保存')
  const [save, response] = await received.promise
  assert.ok(response.ok(), await response.text())
  await raw(first).fill('提交后继续输入')
  await click(next, '接管编辑')
  await next.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '提交后继续输入')
  await raw(next).fill('林渡走来。')
  const late = first.waitForResponse(r => r.request().method() === 'PATCH')
  release.resolve()
  await late
  await next.reload()
  assert.equal(await raw(next).inputValue(), '林渡走来。')
  const saved = (await response.json()).data
  assert.deepEqual(await receipt(save), saved)
  assert.equal(saved.raw_text, '访客离场。')
  const stale = await context.request.patch(chapter, { data: { raw_text: create.raw_text } })
  assert.equal(stale.status(), 422)
  assert.equal((await send(chapter)).basis_version, saved.basis_version)
  await raw(remote).fill('访客远行。')
  await click(remote, '保存')
  await remote.getByText('正式章节已更新', { exact: true }).waitFor()
  assert.equal(await raw(remote).inputValue(), '访客远行。')
  assert.equal((await send(chapter)).basis_version, saved.basis_version)
  await click(remote, '保留本地修改')
  await click(remote, '保存')
  await remote.getByText('章节已保存').waitFor()
  const official = await send(chapter)
  assert.equal(official.raw_text, '访客远行。')
  assert.deepEqual(official.source_identities, [{ ...create.source_identities[0], needs_review: true }])
  await next.reload()
  await next.getByText('正式章节已更新', { exact: true }).waitFor()
  await click(next, '保留本地修改')
  const submitted = next.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await click(next, '分析原文')
  const task = (await (await submitted).json()).data.task_id
  const taskUrl = studio.replace('/studio', '/film/tasks/') + task
  const waitStatus = async expected => {
    const deadline = Date.now() + 15000
    while ((await send(taskUrl + '/status')).status !== expected) {
      assert.ok(Date.now() < deadline, expected)
      await delay(50)
    }
  }
  await waitStatus('running')
  const cancelled = next.waitForResponse(r => r.url().endsWith('/cancel'))
  await click(next, '取消分析')
  const cancel = await cancelled
  const stop = (await cancel.json()).data
  assert.ok(stop.cancel_requested)
  const replay = await send(taskUrl + '/cancel', 'POST', cancel.request().postDataJSON())
  assert.equal(replay.task_id, task)
  assert.ok(replay.cancel_requested)
  // MySQL DATETIME 在持久化后只保留秒精度。
  assert.ok(Math.abs(replay.cancel_requested_at_ts - stop.cancel_requested_at_ts) < 1)
  await raw(next).fill('取消后继续输入')
  await writeFile(output + '/browser.ready', '')
  await waitStatus('cancelled')
  await next.getByRole('button', { name: '保存', exact: true }).waitFor()
  assert.equal(await raw(next).inputValue(), '取消后继续输入')
  assert.deepEqual(await send(chapter), official)
  const before = await history()
  assert.equal(before.length, 3)
  await click(next, '版本历史')
  await next.getByRole('button', { name: /比较记录 #/ }).last().click()
  assert.equal(await next.getByRole('textbox', { name: '记录 · 章节原文' }).isEditable(), false)
  await click(next, '放弃修改并恢复到草稿')
  await next.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  assert.equal(await raw(next).inputValue(), create.raw_text)
  assert.deepEqual(await send(chapter), official)
  const lost = next.waitForEvent('requestfailed', r => r.method() === 'PATCH')
  let restore
  await next.route('**/chapters/' + create.id, async route => {
    restore = route.request().postDataJSON()
    const result = await route.fetch()
    assert.ok(result.ok(), await result.text())
    await route.abort()
  }, { times: 1 })
  await click(next, '保存')
  await lost
  await raw(next).fill('恢复后续写')
  const lookup = next.waitForRequest(r => r.url().endsWith('/receipts/' + restore.request_id))
  await next.reload()
  await lookup
  assert.equal(await raw(next).inputValue(), '恢复后续写')
  const restored = await receipt(restore)
  assert.equal(restored.raw_text, create.raw_text)
  assert.deepEqual(restored.source_identities, create.source_identities)
  assert.deepEqual(await send(chapters, 'POST', create), original)
  assert.deepEqual(await send(chapter, 'PATCH', save), saved)
  assert.deepEqual(await send(chapter, 'PATCH', restore), restored)
  assert.equal((await send(chapter)).basis_version, restored.basis_version)
  for (const data of [save, restore]) {
    const changed = await remote.request.patch(chapter, { data: { ...data, title: '另一份决定' } })
    assert.equal(changed.status(), 409, await changed.text())
  }
  const after = await history()
  assert.equal(after[0].raw_text, create.raw_text)
  assert.deepEqual(after.slice(1), before)
} finally { await cleanup() }
