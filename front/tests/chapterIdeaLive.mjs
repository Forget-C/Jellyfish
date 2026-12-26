// 仅由 tests.agent_validation.chapter_idea 提供隔离服务和临时目录。
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import react from '@vitejs/plugin-react'

const api = process.argv[2]
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const cacheDir = await mkdtemp('.vite-idea-')
const server = await createServer({
  configFile: false, plugins: [react()], cacheDir,
  server: { host: '127.0.0.1', port: 0, proxy: { '/api': api } },
})
let browser
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(35000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const url = origin + '/projects/project?tab=chapters'
  const chapters = api + '/api/v1/studio/chapters'
  const submit = '/api/v1/text/idea/tasks'
  const submissions = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith(submit)) submissions.push(request.postDataJSON())
  })
  const read = async url => (await (await page.request.get(url, { failOnStatusCode: true })).json()).data
  const result = id => read(api + '/api/v1/film/tasks/' + id + '/result')
  const ids = async () => (await read(chapters + '?project_id=project')).items.map(item => item.id)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const advice = field('本次生成建议')
  const candidate = field('候选稿')
  const start = async mode => {
    await page.goto(url)
    await button(/新建章节/).click()
    await page.getByRole('radio', { name: mode }).check()
  }
  const post = path => page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST')
  const generate = async (name = '再次生成') => {
    const pending = post(submit)
    await button(name).click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const { task_id: id } = (await response.json()).data
    console.log(name, id)
    return { id, input: response.request().postDataJSON() }
  }
  const waitForRequest = async gate => {
    const deadline = Date.now() + 20000
    while (!existsSync(process.argv[3] + '/' + gate + '.received')) {
      assert.ok(Date.now() < deadline, gate)
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
  const release = gate => writeFile(process.argv[3] + '/' + gate, '')
  await start('已有章节内容')
  await field('章节名称').fill('归途')
  await raw.fill('天亮了。')
  await start('从创意开始')
  await field('章节名称').fill('归途')
  await field('最初创意').fill('夜航')
  await raw.fill('旧稿。')
  await advice.fill('写潮声')
  const first = await generate('生成候选稿')
  await waitForRequest('recover')
  await button('取消生成').waitFor()
  await page.reload()
  await button(/新建章节/).click()
  await button(/续写 · 归途.*旧稿/).click()
  await button('取消生成').waitFor()
  assert.equal(await field('最初创意').inputValue(), '夜航')
  assert.equal(await advice.inputValue(), '写潮声')
  assert.equal(await raw.inputValue(), '旧稿。')
  await release('recover')
  assert.equal(await candidate.inputValue(), '潮水涌来。')
  const replay = async input => page.request.post(api + submit, { data: input })
  const original = (await (await replay(first.input)).json()).data
  assert.ok(original.reused)
  assert.equal(original.task_id, first.id)
  for (const change of [{ draft: '异稿' }, { suggestion: '换建议' }]) {
    assert.equal((await replay({ ...first.input, ...change })).status(), 409)
  }
  await raw.fill('改稿。')
  await advice.fill('写海风')
  const failed = await generate()
  await button('按原输入重试').waitFor()
  assert.equal((await result(failed.id)).status, 'failed')
  await advice.fill('写灯')
  const retry = await generate('按原输入重试')
  assert.equal(retry.input.retry_of_task_id, failed.id)
  assert.equal(await candidate.nth(1).inputValue(), '海风起。')
  assert.equal(await advice.inputValue(), '写灯')
  const next = await generate()
  assert.equal(await candidate.nth(2).inputValue(), '灯亮了。')
  await button('不用此稿').first().click()
  assert.equal(await raw.inputValue(), '改稿。')
  await button('核对候选稿').last().click()
  await field('编辑候选稿').fill('灯光亮起。')
  await button('预览整篇替换').click()
  await button('整篇应用').click()
  assert.equal(await raw.inputValue(), '灯光亮起。')
  await advice.fill('')
  const late = await generate()
  await waitForRequest('late')
  await raw.fill('灯光亮起。已靠岸。')
  await release('late')
  assert.equal(await candidate.nth(2).inputValue(), '迟到稿。')
  assert.equal(await raw.inputValue(), '灯光亮起。已靠岸。')
  assert.deepEqual(await ids(), ['chapter'])
  const create = async (idea, text) => {
    const receipt = post('/studio/chapters')
    await button('创建并继续').click()
    if (idea) await button('确认创建').click()
    const response = await receipt
    assert.equal(response.status(), 201)
    const { id, request_id } = response.request().postDataJSON()
    const path = chapters + '/' + id
    const saved = await read(path + '/receipts/' + request_id)
    assert.equal(saved.id, id)
    const history = await read(path + '/history')
    assert.equal(history.length, 1)
    for (const row of [saved, await read(path), ...history]) {
      assert.equal(row.raw_text, text)
      assert.doesNotMatch(JSON.stringify(row), /夜航|写灯|写海风|写潮声|潮水涌来|迟到稿/)
    }
    console.log(id, request_id)
    return id
  }
  const chapter = await create(true, '灯光亮起。已靠岸。')
  assert.equal(first.input.draft_id, chapter)
  for (const [task, text] of [[first, '潮水涌来。'], [retry, '海风起。'], [next, '灯亮了。'], [late, '迟到稿。']]) {
    const row = await result(task.id)
    assert.equal(row.metadata.draft_id, chapter)
    assert.equal(row.metadata.project_id, 'project')
    assert.equal(row.result.candidate, text)
  }
  await page.goto(url)
  await button(/归途 · 编辑章节/).click()
  assert.equal(await raw.inputValue(), '灯光亮起。已靠岸。')
  assert.equal(await page.getByRole('radio', { name: '从创意开始' }).count(), 0)
  await page.goto(url)
  await button(/新建章节/).click()
  await button('续写 · 归途').click()
  assert.equal(await raw.inputValue(), '天亮了。')
  assert.equal(await field('最初创意').count(), 0)
  await field('章节名称').fill('清晨')
  const direct = await create(false, '天亮了。')
  assert.deepEqual(submissions, [first, failed, retry, next, late].map(task => task.input))
  assert.deepEqual((await ids()).sort(), ['chapter', chapter, direct].sort())
} finally {
  await browser?.close()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
