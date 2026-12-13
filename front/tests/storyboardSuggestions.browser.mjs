import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-suggestions-', port: 4808, apiPort: 8808, env: { CANVAS_TEST_CONTEXT: '1' },
})
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
try {
  const raw = '转身。起身。站定。'
  const chapters = studio + '/chapters'
  await request(chapters, 'POST', { id: 'notes', project_id: 'canvas-project', index: 0, title: '动作', raw_text: raw })
  const id = crypto.randomUUID()
  const path = chapters + '/notes/storyboard-drafts/' + id + '?project_id=canvas-project'
  const scenes = ['开场', '转场', '结尾'].map((title, i) => ({
    id: 's' + i, title, selected: true, span: { start: i * 3, end: i * 3 + 3 },
  }))
  await request(path, 'PUT', { revision: 0, stage: 'configure', scenes, source_version: createHash('sha256').update(raw).digest('hex') })
  const page = await device()
  page.on('pageerror', error => console.error(error.message))
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=notes&draft=' + id)
  await button('原文与解释').click()
  await button('编辑共享解释').click()
  await button('添加全章解释').click()
  const notes = page.getByLabel('解释内容', { exact: true })
  await notes.fill('保留窗边自然光')
  await button('本场排除').click()
  await button('保存共享解释').click()
  await button('编辑共享解释').click()
  const original = (await request(path)).shooting_notes
  await button('分析全章解释').click()
  const suggestion = name => page.getByRole('article', { name, exact: true })
  await suggestion('保持左侧通道畅通').getByText('全章', { exact: true }).waitFor()
  const local = suggestion('起身时扶住椅背')
  await local.getByText('适用场次 · 转场').waitFor()
  await local.getByRole('button', { name: '定位原文' }).click()
  const source = page.getByLabel('解释范围原文')
  await page.waitForFunction(node => node.value.slice(node.selectionStart, node.selectionEnd) === '起身。', await source.elementHandle())
  await source.press('Escape')
  assert.deepEqual((await request(path)).shooting_notes, original)
  await local.getByRole('button', { name: '采用解释' }).click()
  await button('返回分镜配置').click()
  await button('放弃修改').click()
  await button('编辑共享解释').click()
  assert.deepEqual((await request(path)).shooting_notes, original)
  await button('采用无冲突建议（2）').click()
  assert.deepEqual(await notes.evaluateAll(items => items.map(item => item.value)),
    ['保留窗边自然光', '保持左侧通道畅通', '起身时扶住椅背'])
  const unknown = suggestion('背向光源')
  assert.ok(await unknown.getByRole('button', { name: '采用解释' }).isDisabled())
  await unknown.getByRole('button', { name: '补充范围' }).click()
  await source.press('Home')
  for (let i = 0; i < 9; i++) await source.press('ArrowRight')
  for (let i = 0; i < 3; i++) await source.press('Shift+ArrowLeft')
  assert.equal(await source.evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd)), '站定。')
  await button('确定选段').click()
  await unknown.getByText('适用场次 · 结尾').waitFor()
  await unknown.getByRole('button', { name: '补充范围' }).and(page.locator(':focus')).waitFor()
  await unknown.getByRole('button', { name: '交由生成设计' }).click()
  await suggestion('关闭顶灯').getByRole('button', { name: '忽略' }).click()
  await button('保存共享解释').click()
  await button('编辑共享解释').waitFor()
  await page.reload()
  await button('原文与解释').click()
  await button('编辑共享解释').click()
  await button('分析全章解释').waitFor()
  await page.getByText('已忽略 · 关闭顶灯').waitFor()
  await page.getByText('原文依据 · 转身。', { exact: true }).waitFor()
  const saved = (await request(path)).shooting_notes
  assert.deepEqual(saved[0], original[0])
  assert.equal(saved[1].excerpt, '转身。')
  assert.equal(saved[1].scope, null)
  assert.deepEqual(saved[2].scope, { start: 3, end: 6 })
  assert.equal(saved[3].choice, 'delegate')
  assert.deepEqual(saved[3].scope, { start: 6, end: 9 })
  assert.equal(saved[4].choice, 'skip')
  await button('分析全章解释').click()
  await page.getByRole('region', { name: '管理解释' }).getByRole('alert').waitFor()
  assert.deepEqual((await request(path)).shooting_notes, saved)
  await button('返回分镜配置').click()
  await button('生成分镜（3 场）').click()
  await button('创建画布').waitFor()
  const calls = (await (await fetch(api + '/test/runtime-controls')).json()).storyboard_note_requests
  assert.deepEqual(calls['转身。'].map(note => note.text), ['保持左侧通道畅通'])
  assert.deepEqual(calls['起身。'].map(note => note.text), ['保留窗边自然光', '保持左侧通道畅通', '起身时扶住椅背'])
  assert.deepEqual(calls['站定。'].map(note => note.text), ['保留窗边自然光', '保持左侧通道畅通', '背向光源'])
  assert.equal(calls['站定。'].at(-1).choice, 'delegate')
  console.log('Storyboard suggestions passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
