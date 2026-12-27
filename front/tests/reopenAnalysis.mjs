import assert from 'node:assert/strict'

// 只重放页面原提交，检查重开期间没有发起新的分析或写入历史。
export async function reopenAnalysis(page, response, task) {
  const url = new URL(response.url())
  const tasks = url.origin + '/api/v1/film/tasks'
  const read = async path => {
    const res = await page.request.get(tasks + path)
    assert.ok(res.ok())
    return (await res.json()).data
  }
  const path = '/' + task + '/result'
  const before = await read(path)
  assert.equal(before.status, 'succeeded')
  const replay = await page.request.post(url.href, { data: response.request().postDataJSON() })
  const { data } = await replay.json()
  assert.ok(data.reused)
  assert.equal(data.task_id, task)
  const writes = []
  const watch = req => {
    if (req.url().includes('/studio/chapters') && req.method() !== 'GET') writes.push(req.url())
  }
  page.on('request', watch)
  await page.reload()
  if (before.result.draft_id && !before.result.chapter_id) {
    await page.getByRole('button', { name: /新建章节/ }).click()
    await page.getByRole('button', { name: /续写 · 合成稿/ }).click()
  }
  await page.getByRole('textbox', { name: '章节原文', exact: true }).waitFor()
  const listed = (await read('')).items.filter(item => item.task_id === task)
  assert.equal(listed.length, 1)
  assert.equal(listed[0].status, before.status)
  assert.deepEqual(await read(path), before)
  page.off('request', watch)
  assert.deepEqual(writes, [])
}
