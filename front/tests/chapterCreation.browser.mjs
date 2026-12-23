import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-creation-', port: 16101, apiPort: 17101, env: {},
})
try {
  const page = await device()
  await page.context().grantPermissions(['clipboard-write'], { origin })
  const project = 'canvas-project'
  const url = origin + '/projects/' + project + '?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const textbox = name => page.getByRole('textbox', { name, exact: true })
  const idea = '林渡推开门，看见了十年前已经去世的父亲。'
  const writes = []
  page.on('request', request => {
    if (request.method() === 'POST') writes.push(new URL(request.url()).pathname)
  })
  for (const [title, mode, thought, body] of [
    ['结尾', '已有章节内容', '', idea],
    ['手写', '从创意开始', idea, '门开了。父亲在门后。'],
    ['待写', '从创意开始', idea, ''],
    ['空章', '已有章节内容', '', ''],
    ['大纲', '已有章节内容', '', '一、重逢\n二、离开'],
    ['小说', '已有章节内容', '', '雨停了。父亲撑着伞，站在桥头。'],
    ['剧本', '已有章节内容', '', '1-1 桥头 外 日\n父亲：回来了？'],
    ['逐镜稿', '已有章节内容', '', '镜03 近景\n镜01 远景'],
    ['混合稿', '已有章节内容', '', '提纲：重逢\n\n雨停了。\n父亲：回来了？\n镜03 近景\n镜01 远景'],
    ['构思前', '从创意开始', '', ''],
  ]) {
    console.log(title)
    if (title === '待写') await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(url)
    await page.getByRole('button', { name: /新建章节/ }).click()
    await page.getByRole('radio', { name: mode }).check()
    await textbox('章节名称').fill(title)
    if (thought) await textbox('最初创意').fill(thought)
    if (body) {
      await textbox('章节原文').focus()
      if (mode === '已有章节内容') {
        await page.evaluate(text => navigator.clipboard.writeText(text), body)
        await page.keyboard.press('ControlOrMeta+v')
      } else await page.keyboard.insertText(body)
      assert.equal(await textbox('章节原文').inputValue(), body)
    }
    assert.ok(await page.getByRole('radio', { name: mode }).isChecked())
    if (thought) {
      await button('创建并继续').click()
      await button('返回编辑').click()
      assert.equal(await textbox('最初创意').inputValue(), thought)
      assert.equal(await textbox('章节原文').inputValue(), body)
    }
    const response = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
    await button('创建并继续').click()
    if (thought) await button('确认创建').click()
    const receipt = await response
    assert.equal(receipt.status(), 201)
    const chapter = (await receipt.json()).data
    const read = await page.request.get(studio + '/chapters/' + chapter.id)
    const history = await page.request.get(studio + '/chapters/' + chapter.id + '/history')
    const records = (await history.json()).data
    assert.deepEqual(records.map(record => [record.title, record.raw_text]), [[title, body]])
    if (thought) assert.ok(!JSON.stringify(records).includes(thought))
    for (const value of [receipt.request().postDataJSON(), chapter, (await read.json()).data]) {
      assert.equal(value.title, title)
      assert.equal(value.project_id, project)
      assert.equal(value.raw_text, body)
      if (thought) assert.ok(!JSON.stringify(value).includes(thought))
    }
    await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
    await page.goto(url)
    await page.getByRole('button', { name: new RegExp(title + ' · 编辑章节') }).click()
    assert.equal(await textbox('章节原文').inputValue(), body)
    assert.equal(await page.getByText('从创意开始', { exact: true }).count(), 0)
    assert.equal(await textbox('最初创意').count(), 0)
  }
  assert.deepEqual(writes, Array(10).fill('/api/v1/studio/chapters'))
} finally {
  await cleanup()
}
