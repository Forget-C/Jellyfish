import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-object-reading-', port: 5108, apiPort: 9108, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const control = api + '/test/runtime-controls'
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const text = '甲组。' + '路灯。🌙'.repeat(800) + '小张。' + '穿过大街。'.repeat(800) + '老李。'
  const long = '穿着米白色风衣。'.repeat(150)
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '依据', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: Array.from(text).length } }] }, 'PUT')
  await send(control, { group_members: [
    { kind: 'character', name: '小张', excerpt: '小张。', description: '' },
    { kind: 'character', name: '老李', excerpt: '老李。', description: long },
  ] })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project + '?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('提取对象').click()
  const card = name => page.getByRole('article', { name: name + ' · 待确认' })
  await card('小张').getByText('小张。', { exact: true }).waitFor({ timeout: 6000 })
  const summary = card('老李').getByText(long, { exact: true })
  assert.ok((await summary.boundingBox()).height <= 36)
  const reading = page.getByRole('region', { name: '本场原文', exact: true })
  const top = () => reading.evaluate(node => node.scrollTop)
  const scroll = value => reading.evaluate((node, value) => { node.scrollTop = value }, value)
  const open = async name => {
    await button('查看' + name + '详情').click()
    await reading.waitFor()
    assert.equal(await reading.textContent(), text)
    assert.equal(await reading.getByRole('mark').textContent(), name + '。')
  }
  const back = () => button('返回对象列表').click()
  await open('小张')
  await scroll(200)
  await back()
  await open('老李')
  assert.equal(await page.getByRole('textbox', { name: '本场描述' }).inputValue(), long)
  await scroll(360)
  await back()
  await open('小张')
  assert.equal(await top(), 200)
  await button('定位依据').click()
  assert.ok(await top() > 200)
  await reading.selectText()
  assert.equal(await page.evaluate(() => getSelection().toString()), text)
  await scroll(200)
  await back()
  await open('老李')
  assert.equal(await top(), 360)
  await back()
  const state = await read()
  await send(control, { group_members: [
    { kind: 'character', name: '小张', excerpt: '小张。', description: '第二批' },
    { kind: 'character', name: '老李', excerpt: '老李。', description: long },
  ] })
  await button('重新提取').click()
  await card('小张').getByText('第二批', { exact: true }).waitFor({ timeout: 6500 })
  assert.notEqual((await read()).object_task_ids.a, state.object_task_ids.a)
  await open('小张')
  assert.ok(await top() > 200)
} catch (error) {
  console.error(error, (await page.locator('body').innerText()).slice(-600), output)
  throw error
} finally { await cleanup() }
