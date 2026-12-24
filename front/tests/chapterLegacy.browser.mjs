import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 仅用存储构造升级前样本。经真实章节入口、受控身份与公开 API 核对承接，不替代业务写入。
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-legacy-', port: 19257, apiPort: 18257, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_LEGACY_CHAPTERS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const url = origin + '/projects/' + project + '?tab=chapters'
  const old = 'jellyfish:chapter:' + project + ':'
  const current = 'jellyfish:chapter:v1:owner:default:admin:' + project + ':'
  const id = 'new:' + crypto.randomUUID()
  const draft = { title: '升级前', raw: '旧稿正文', condensed: '旧稿精简', notes: [], idea: '旧创意' }
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const seed = (key, value) => page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [key, value])
  const read = key => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
  const start = async (user = 'admin') => {
    await send(controls, { subject: ['default', user] })
    await page.goto(url)
    await button(/新建章节/).click()
    await raw.waitFor()
  }
  await page.goto(url)
  await seed(old + id, draft)
  await start('other')
  assert.equal(await button(/续写/).count(), 0)
  assert.deepEqual(await read(old + id), draft)
  await start()
  assert.equal(await button('续写 · 升级前').count(), 1)
  assert.deepEqual(await read(old + id), draft)
  await button('续写 · 升级前').click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '旧稿正文')
  assert.equal(await read(old + id), null)
  const migrated = await read(current + id)
  for (const key of Object.keys(draft)) assert.deepEqual(migrated[key], draft[key])

  // 同一编号重新出现旧稿。仅独立修改需要对照，不按时间覆盖新版。
  await raw.fill('新稿正文')
  await seed(old + id, draft)
  await start()
  await button('续写 · 升级前').click()
  await button('保留当前暂存').click({ timeout: 3000 })
  assert.equal(await raw.inputValue(), '新稿正文')
  assert.equal(await read(old + id), null)
  await seed(old + id, { ...draft, raw: '新稿正文' })
  await start()
  await button('续写 · 升级前').click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '新稿正文')
  assert.equal(await read(old + id), null)
  await seed(old + id, draft)
  await start()
  await button('续写 · 升级前').click()
  await button('改用旧稿').click()
  assert.equal(await raw.inputValue(), '旧稿正文')
  assert.equal(await read(old + id), null)

  // 正式创建已带实例标识，只有升级前的隔离样本能承接无版本暂存。
  const chapterId = 'legacy-analysis'
  const key = 'edit:' + chapterId
  const chapters = studio + '/chapters'
  const base = await send(chapters + '/' + chapterId)
  const formal = { base, title: base.title, raw: '已有章本机修改', condensed: '', notes: [] }
  const edit = async () => {
    await page.goto(url)
    await button(/旧雨夜 · 编辑章节/).click()
  }
  const simplify = 'jellyfish:simplification:' + project + ':' + chapterId
  const requestId = crypto.randomUUID()
  await page.evaluate(([key, requestId]) => sessionStorage.setItem(key, JSON.stringify({ source: '已有章本机修改', requestId })), [simplify, requestId])
  await seed(old + key, formal)
  await edit()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '已有章本机修改', null, { timeout: 3000 })
  assert.equal(await read(old + key), null)
  assert.equal((await read(current + key)).base.basis_version, base.basis_version)
  assert.equal(await page.evaluate(k => sessionStorage.getItem(k), simplify), null)
  assert.equal((await read(current + key)).unverifiedSimplify.requestId, requestId)
  assert.equal((await send(chapters + '/' + chapterId)).raw_text, '林渡走来，他坐下。')

  // 有效旧项遇到空间不足不可清除，重开后可重试。损坏项只取回可识别文字。
  const extra = 'new:' + crypto.randomUUID()
  const other = 'jellyfish:chapter:unrelated:' + extra
  await seed(other, draft)
  await seed(old + extra, { ...draft, title: '空间不足样本' })
  await start()
  await page.evaluate(key => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException('full', 'QuotaExceededError')
      set.call(this, name, value)
    }
  }, current + extra)
  await button('续写 · 空间不足样本').click()
  await page.getByText(/旧稿未能承接/).waitFor()
  assert.equal((await read(old + extra)).raw, draft.raw)
  assert.equal(await read(current + extra), null)
  await start()
  await button('续写 · 空间不足样本').click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '旧稿正文')
  assert.equal(await read(old + extra), null)
  assert.deepEqual(await read(other), draft)
  for (const invalid of [{ notes: '损坏' }, { relationDrafts: {} }, { relationDrafts: [{ action: '确认', reason: '', evidence: [null] }] }]) {
    const damaged = { ...formal, raw: '仅复制这一段', ...invalid }
    await seed(old + key, damaged)
    await edit()
    await page.getByText(/旧稿损坏/).waitFor({ timeout: 3000 })
    await page.getByText('仅复制这一段', { exact: true }).waitFor()
    await button('继续打开章节').click()
    assert.equal(await raw.inputValue(), formal.raw)
    assert.deepEqual(await read(old + key), damaged)
  }

  // 升级前的正式基线已过期，编辑入口须先核对，不因打开旧稿发生正式写入。
  const mismatch = { ...formal, base: { ...base, id: crypto.randomUUID() }, raw: '其他章节内容' }
  await seed(old + key, mismatch)
  await edit()
  assert.equal(await raw.inputValue(), formal.raw)
  assert.deepEqual(await read(old + key), mismatch)
  const another = 'legacy'
  const original = await send(chapters + '/' + another)
  await seed(old + 'edit:' + another, { ...formal, title: original.title, base: original })
  await send(chapters + '/' + another, { raw_text: '异端已改' }, 'PATCH')
  await page.goto(url)
  await button(/旧渡口 · 编辑章节/).click()
  await page.getByText('他处已更新 · 待核对', { exact: true }).waitFor()
  assert.equal((await send(chapters + '/' + another)).raw_text, '异端已改')
} finally {
  await cleanup()
}
