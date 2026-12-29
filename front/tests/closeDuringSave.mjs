import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function closeDuringSave({ openCanvas, device, canvasUrl, canvasPath, applied, read }) {
  const document = structuredClone(applied.document)
  document.cards.push({ id: 'note', type: 'content.text', text: '原备注' })
  await read(canvasPath, { request_id: crypto.randomUUID(), expected_revision: applied.revision, document }, 'PUT')
  const holder = await openCanvas()
  const next = await openCanvas()
  const take = next.getByRole('button', { name: '取得编辑权' })
  await take.waitFor()
  const input = tab => tab.getByRole('textbox', { name: '文本内容', exact: true })
  const note = doc => doc.cards.find(card => card.id === 'note').text
  const writes = []
  // 只扣住真实回执，服务端已提交。第二次保存回执随关窗丢失。
  const hold = async tab => {
    const release = Promise.withResolvers()
    const saved = Promise.withResolvers()
    await tab.route('**/generation-canvases/' + applied.id + '?*', async route => {
      if (route.request().method() !== 'PUT') return route.continue()
      const body = route.request().postDataJSON()
      writes.push([tab === holder ? 'old' : 'new', body.expected_revision, note(body.document)])
      console.log('自动保存', body.request_id, writes.at(-1))
      const response = await route.fetch().catch(saved.reject)
      if (!response) return
      saved.resolve(response)
      await release.promise
      if (!tab.isClosed()) await route.fulfill({ response })
    })
    return { release: release.resolve, saved }
  }
  const old = await hold(holder)
  const current = await hold(next)
  const check = async (pending, revision, text) => {
    const timeout = setTimeout(() => pending.reject(new Error('未收到自动保存回执')), 15000)
    const response = await pending.promise.finally(() => clearTimeout(timeout))
    assert.ok(response.ok(), await response.text())
    const actual = await read(canvasPath)
    assert.equal(actual.revision, revision)
    assert.equal(note(actual.document), text)
  }
  try {
    await openCanvasCard(holder, 'note')
    await input(holder).fill('接管前正式备注')
    await check(old.saved, applied.revision + 2, '接管前正式备注')
    await input(holder).fill('接管前续写')
    await take.click()
    await holder.getByText('此画布当前只读', { exact: true }).waitFor()
    const restore = next.getByRole('button', { name: '恢复本地内容' })
    await restore.click()
    await restore.waitFor({ state: 'hidden' })
    await openCanvasCard(next, 'note')
    assert.equal(await input(next).inputValue(), '接管前续写')
    await input(next).fill('接管后正式备注')
    await check(current.saved, applied.revision + 3, '接管后正式备注')
    await input(next).fill('关窗前临时备注')
    const late = holder.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(applied.id))
    old.release()
    assert.ok((await late).ok())
    assert.equal(await input(next).inputValue(), '关窗前临时备注')
    await Promise.all([holder.close(), next.close()])
  } finally {
    old.release()
    current.release()
  }
  assert.deepEqual(writes, [['old', applied.revision + 1, '接管前正式备注'], ['new', applied.revision + 2, '接管后正式备注']])
  const fresh = await device()
  const response = await fresh.request.get(canvasPath)
  console.log('关窗后首读', response.status(), applied.id)
  assert.ok(response.ok(), await response.text())
  const saved = (await response.json()).data
  assert.equal(saved.revision, applied.revision + 3)
  assert.equal(note(saved.document), '接管后正式备注')
  assert.deepEqual(saved.document.fixed_source, applied.document.fixed_source)
  // 模拟已离开旧窗口的请求迟到，不能把较新备注写回旧值。
  const stale = await fresh.request.put(canvasPath, { data: {
    request_id: crypto.randomUUID(), expected_revision: applied.revision + 1, document,
  } })
  assert.equal(stale.status(), 409, await stale.text())
  assert.deepEqual(await read(canvasPath), saved)
  assert.deepEqual((await read(canvasPath.replace('?', '/runtime?'))).runs, [])
  await fresh.goto(canvasUrl)
  await openCanvasCard(fresh, 'note')
  assert.equal(await input(fresh).inputValue(), '接管后正式备注')
}
