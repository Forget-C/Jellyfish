import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-organization-progress-', port: 5229, apiPort: 9229, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 760 } })
try {
  const send = async (url, data, method = 'POST') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const control = api + '/test/runtime-controls'
  const objects = Array.from({ length: 24 }, (_, i) => '访客' + i + '。')
  const parts = ['甲组。林医生就是林渡，左眉有疤。', '乙组。林渡左眉有疤，回家换衣。', '甲组。林渡左眉有疤，天台远望。']
  const person = (name, excerpt) => ({ name, kind: 'character', excerpt, description: excerpt })
  const sources = Object.fromEntries(parts.map((text, i) => [text + (i ? '' : objects.join('')),
    [person(i ? '林渡' : '林医生', text.slice(3)), ...(i ? [] : objects.map(text => person(text.slice(0, -1), text)))] ]))
  const raw = Object.keys(sources).join('')
  const path = studio + '/chapters/progress/storyboard-drafts/' + crypto.randomUUID()
  await send(studio + '/chapters', { id: 'progress', project_id: 'canvas-project', title: '整理', index: 0, raw_text: raw })
  let end = 0
  await send(path + '?project_id=canvas-project', { revision: 0, stage: 'configure', name: '进度核对',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: Object.keys(sources).map((text, i) => ({ id: 's' + i, title: '办公区' + i,
      span: { start: end, end: end += text.length } })) }, 'PUT')
  await send(control, { organization_sources: sources, hold_reference_update: true, hold_organization: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('进度核对').click()
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  const extracting = page.getByText('提取中 3 场', { exact: true })
  await extracting.waitFor({ timeout: 4000 })
  await button('全场对象管理').click()
  await page.reload()
  await extracting.waitFor()
  await send(control, { hold_reference_update: false })
  const organizing = page.getByText('核对对象身份', { exact: true })
  await organizing.waitFor()
  assert.equal(await extracting.count(), 0)
  await page.reload()
  await organizing.waitFor()
  const search = page.getByRole('textbox', { name: '搜索对象' })
  const summary = page.getByRole('status', { name: '对象与分组' })
  await summary.filter({ hasText: '对象 27 · 分组 27' }).waitFor({ timeout: 4000 })
  assert.equal(await summary.innerText(), '对象 27 · 分组 27')
  await search.fill('林渡')
  assert.equal(await summary.innerText(), '匹配 · 对象 2/27 · 分组 2/27')
  assert.ok(await summary.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth))
  await search.clear()
  const nav = page.getByRole('navigation', { name: '对象分组' })
  const description = page.getByRole('textbox', { name: '本场描述' })
  await nav.getByRole('button', { name: /^访客0 人物/ }).click()
  const saved = page.waitForResponse(response => response.url().includes('/candidate-edits') && response.ok())
  await description.fill('保留我的手动描述')
  await saved
  await nav.getByRole('button', { name: /^林渡 人物/ }).last().click()
  await description.focus()
  assert.match(await description.inputValue(), /天台远望/)
  assert.ok(await description.evaluate(el => document.activeElement === el))
  await nav.evaluate(el => { el.scrollTop = 240 })
  await send(control, { hold_organization: false })
  await organizing.waitFor({ state: 'hidden' })
  await page.getByText('整理完成', { exact: true }).waitFor()
  await page.getByText('对象 27 · 分组 25', { exact: true }).waitFor({ timeout: 4000 })
  assert.equal(await description.count(), 1)
  assert.ok(await description.evaluate(el => document.activeElement === el))
  assert.match(await description.inputValue(), /天台远望/)
  assert.equal(await nav.evaluate(el => el.scrollTop), 240)
  assert.equal(await button('收起成员').count(), 0)
  await nav.getByRole('button', { name: /^访客0 人物/ }).click()
  assert.equal(await description.inputValue(), '保留我的手动描述')
  await button('返回').click()
  await button('更多操作：访客0').click()
  await page.getByRole('menuitem', { name: '删除对象' }).click()
  await button('确认删除').click()
  await button('更多操作：访客0').waitFor({ state: 'hidden' })
  await button('全场对象管理').click()
  await page.getByText('对象已不存在', { exact: true }).waitFor({ timeout: 4000 })
  await button('返回对象列表').click()
  await nav.getByRole('button', { name: /^访客1 人物/ }).click()
  assert.equal(await description.inputValue(), '访客1。')
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
