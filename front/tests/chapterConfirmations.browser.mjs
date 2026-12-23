import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '青年林渡进门。老年林渡迎接。林渡转身。阿青守门。另一个人是谁故意不说明。'
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '跨时相见',
  roles: [
    { name: '青年', scope: '进门时', reason: '来自过去', unit: 1, excerpt: '青年林渡进门' },
    { name: '老年', scope: '迎接时', reason: '来自未来', unit: 1, excerpt: '老年林渡迎接' },
  ],
  role_questions: [{ unit: 1, excerpt: '林渡转身', reason: '阶段不明' }],
}, { unit: 1, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '守门者' }]
const references = [
  { excerpt: '另一个人', role: '主体', reason: '原文留白', targets: [], origin: '原文明示', evidence: ['另一个人是谁故意不说明'], certainty: '有意留白' },
]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-confirmations-', port: 15138, apiPort: 18138,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('确认范围')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  await button('另一个人【有意留白】').press('Escape')
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const read = async () => (await send(studio + '/chapters/' + chapter.id)).understanding
  async function open() {
    await page.goto(url)
    await button(/确认范围 · 编辑章节/).click()
    await button('故事理解').click()
    await button('故事身份').click()
    await button('确认本章').click({ timeout: 4000 })
  }
  const dialog = page.getByRole('dialog', { name: '确认本章' })
  const select = name => dialog.getByRole('checkbox', { name })
  const save = async () => {
    await button('确认所选到草稿').click()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
  }
  await open()
  await select(/身份.*林渡.*章内生效/).check()
  await dialog.getByRole('radio', { name: '仅保留本章' }).check()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.route('**/identity-preview', route => route.abort(), { times: 1 })
  await button('确认本章').click()
  await dialog.getByRole('alert').waitFor()
  assert.ok(await button('确认所选到草稿').isDisabled())
  await dialog.getByRole('button', { name: /重\s*试/ }).click()
  assert.equal(await select(/身份.*林渡/).isChecked(), false)
  assert.ok(await dialog.getByRole('radio', { name: '仅确认本章' }).isChecked())
  const one = button('逐项核对')
  await one.press('Enter')
  await dialog.getByRole('heading', { name: /林渡.*1.*6/ }).waitFor()
  await button('下一项').press('Enter')
  await dialog.getByRole('heading', { name: /青年.*2.*6/ }).waitFor()
  await button('返回总览').press('Enter')
  assert.ok(await one.evaluate(el => el === document.activeElement))
  await select(/身份.*林渡.*章内生效/).check()
  assert.equal(await select(/角色.*青年/).isChecked(), false)
  assert.equal(await select(/角色.*老年/).isChecked(), false)
  await dialog.getByRole('article').filter({ has: page.getByRole('checkbox', { name: /有意留白/ }) }).getByText('查看明细').click()
  await dialog.getByText(/另一个人是谁故意不说明/).waitFor()
  assert.equal(await dialog.getByRole('checkbox').count(), 6)
  await save()
  assert.deepEqual((await read()).confirmations.map(r => r.kind), ['identity'])
  await open()
  await select(/身份.*林渡.*人工确认/).waitFor()
  assert.equal(await select(/角色.*青年/).isChecked(), false)
  await select(/角色.*青年/).check()
  await select(/角色.*老年/).check()
  await select(/有意留白/).check()
  await select(/阶段未定/).check()
  await button('确认所选到草稿').click()
  const pending = button(/撤销待保存确认/)
  await pending.waitFor()
  await page.reload()
  await pending.waitFor()
  const history = () => send(studio + '/chapters/' + chapter.id + '/history')
  const [first] = await history()
  assert.deepEqual(first.understanding.confirmations.map(r => r.kind), ['identity'])
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route('**/chapters/' + chapter.id, async route => {
    const response = await route.fetch()
    await gate
    await route.fulfill({ response })
  }, { times: 1 })
  const sent = page.waitForRequest(r => r.method() === 'PATCH')
  const received = page.waitForResponse(r => r.request().method() === 'PATCH')
  await button('保存').click()
  await sent
  try { await title.fill('续写标题') } finally { release() }
  assert.ok((await received).ok())
  await button('保存').waitFor()
  await page.reload()
  assert.equal(await title.inputValue(), '续写标题')
  await button('确认本章').waitFor()
  assert.equal(await pending.count(), 0)
  await title.fill('确认范围')
  const saved = await read()
  assert.deepEqual(saved.confirmations.map(r => r.kind).sort(), ['identity', 'reference', 'role', 'role', 'stage'])
  assert.deepEqual(saved.references, chapter.understanding.references)
  assert.deepEqual(saved.identity_reading, chapter.understanding.identity_reading)
  await open()
  await select(/身份.*阿青/).waitFor()
  assert.equal(await select(/身份.*阿青/).isChecked(), false)
  await page.goto(url)
  await button(/确认范围 · 编辑章节/).click()
  const before = await history()
  assert.deepEqual(before[0].understanding, saved)
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + first.id + ' ·')).click()
  assert.deepEqual(JSON.parse(await page.getByRole('textbox', { name: '记录 · 原文理解' }).inputValue()), first.understanding)
  await button('整条恢复到草稿').click()
  await page.locator('.chapter-editor-history').waitFor({ state: 'hidden' })
  await page.reload()
  assert.deepEqual(await history(), before)
  assert.deepEqual(await read(), saved)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual(await read(), first.understanding)
  assert.deepEqual((await history()).slice(1), before)
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 2)
} finally {
  await cleanup()
}
