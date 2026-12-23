import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-receipts-', port: 16138, apiPort: 17138, env: {},
})
try {
  const page = await device()
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const title = field('章节名称')
  const status = text => page.getByText(text, { exact: true }).first().waitFor({ timeout: 5000 })
  const chapters = studio + '/chapters'
  const read = async path => {
    const response = await page.request.get(path)
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const writes = []
  page.on('request', request => {
    if (['POST', 'PATCH'].includes(request.method()) && /\/studio\/chapters(\/[^/]+)?$/.test(request.url())) {
      writes.push(request.postDataJSON())
    }
  })
  // Let the server commit before either delivering or dropping its response.
  const submit = async (action, next, drop) => {
    const create = action === '创建并继续'
    const gate = Promise.withResolvers()
    const committed = Promise.withResolvers()
    await page.route(create ? '**/studio/chapters' : '**/studio/chapters/*', async route => {
      const response = await route.fetch()
      committed.resolve(response)
      await gate.promise
      if (drop) await route.abort('connectionreset')
      else await route.fulfill({ response })
    }, { times: 1 })
    try {
      await button(action).click()
      const response = await committed.promise
      assert.ok(response.ok(), await response.text())
      await status(create ? '创建中' : '保存中')
      await raw.fill(next)
      return (await response.json()).data
    } finally { gate.resolve() }
  }
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await status('未保存')
  await title.fill('山路')
  await raw.fill('出发。')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await page.route('**/studio/chapters', route => route.abort('internetdisconnected'), { times: 1 })
  await button('创建并继续').click()
  await status('提交结果待核实')
  const offline = writes.shift()
  const lookup = page.waitForResponse(r => r.url().endsWith('/receipts/' + offline.request_id))
  await button('核实创建结果').click()
  assert.equal((await (await lookup).json()).data, null)
  await status('创建失败')
  assert.equal(writes.length, 0)
  assert.equal(await raw.inputValue(), '出发。')
  const created = await submit('创建并继续', '出发。上山。', true)
  assert.equal(created.id, offline.id)
  const chapter = chapters + '/' + created.id
  const history = () => read(chapter + '/history')
  await status('提交结果待核实')
  await button('核实创建结果').click({ timeout: 4000 })
  await page.waitForURL(url => url.searchParams.has('edit'))
  await page.reload()
  assert.equal(await raw.inputValue(), '出发。上山。')
  assert.equal((await read(chapter)).raw_text, '出发。')
  const first = await history()
  assert.deepEqual(first.map(row => row.raw_text), ['出发。'])
  await title.fill('山路续篇')
  await submit('只保存原文与理解', '登顶。', false)
  await status('未保存')
  await page.reload()
  assert.equal(await raw.inputValue(), '登顶。')
  assert.equal(await title.inputValue(), '山路续篇')
  const second = await history()
  assert.deepEqual(second.slice(1), first)
  for (const row of [second[0], await read(chapter)]) {
    assert.equal(row.title, '山路')
    assert.equal(row.raw_text, '出发。上山。')
  }
  const saved = await submit('保存', '本机续写。', true)
  await status('提交结果待核实')
  const remote = await page.request.patch(chapter, { data: {
    expected_basis_version: saved.basis_version, raw_text: '他处更新。',
  } })
  assert.ok(remote.ok(), await remote.text())
  const before = await history()
  assert.deepEqual(before.map(row => row.raw_text), ['他处更新。', '登顶。', '出发。上山。', '出发。'])
  const receipt = page.waitForResponse(r => r.url().endsWith('/receipts/' + writes[2].request_id))
  await button('核实保存结果').click()
  assert.equal((await (await receipt).json()).data.raw_text, '登顶。')
  await status('正式章节已更新')
  await page.getByText('查看差异', { exact: true }).click()
  const latest = page.getByRole('region', { name: '章节原文', exact: true }).getByRole('textbox', { name: '最新' })
  assert.equal(await latest.innerText(), '他处更新。')
  assert.equal(await raw.inputValue(), '本机续写。')
  assert.equal((await read(chapter)).raw_text, '他处更新。')
  assert.deepEqual(await history(), before)
  assert.equal(writes.length, 3)
  await button('保留本地修改').click()
  const changed = await page.request.patch(chapter, { data: {
    expected_basis_version: (await read(chapter)).basis_version, raw_text: '再次更新。',
  } })
  assert.ok(changed.ok(), await changed.text())
  const after = await history()
  await button('保存').click()
  await status('保存失败')
  await raw.fill('失败后续写。')
  const verify = page.waitForResponse(r => r.url().endsWith('/receipts/' + writes[3].request_id), { timeout: 10000 })
  await page.reload()
  assert.equal((await (await verify).json()).data, null)
  await status('正式章节已更新')
  assert.equal(await raw.inputValue(), '失败后续写。')
  assert.deepEqual(await history(), after)
  assert.equal(writes.length, 4)
  await button('放弃本地修改并使用最新内容').click()
  await status('已保存')
} finally {
  await cleanup()
}
