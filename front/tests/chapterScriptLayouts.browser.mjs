import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const full = ['第1场 门口 夜', '动作：林渡和阿旧站在门边。', '动作：门外传来一个声音。', '动作：他开枪。',
  '第2场 车间 夜', '动作：铃响。', '动作：黑衣人就是林渡，此时不能露脸。', '黑衣人：那人是谁？'].join('\n')
const identities = ['林渡', '阿旧'].map(name => ({
  name, unit: 2, excerpt: name, attributes: { kind: 'person' }, reason: '具名人物',
}))
const references = [
  ...identities.map(({ name }, i) => ({ excerpt: name, targets: [i], certainty: '已确定', role: '主体',
    reason: '原名', evidence: ['林渡和阿旧站在门边'] })),
  { excerpt: '一个声音', targets: [], certainty: '有意留白', role: '声源', origin: '原文明示',
    reason: '原文只交代声音', evidence: ['门外传来一个声音'] },
  { excerpt: '黑衣人', occurrence: 2, targets: [0], certainty: '已确定', role: '说话人', concealed: true,
    reason: '原文限制', evidence: ['黑衣人就是林渡', '此时不能露脸'] },
  ...['他', '那人', '那人'].map((excerpt, i) => ({ excerpt, occurrence: i === 2 ? 2 : 1, targets: [0, 1], certainty: '多候选', role: '主体',
    reason: '林渡和阿旧都有可能', evidence: ['林渡和阿旧站在门边'] })),
]
const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-layouts-', port: 16755, apiPort: 17755,
  env: { CANVAS_BROWSER_REWRITE: JSON.stringify({ '': { changes: [{ index: 0, text: '钟声响起。' }] } }), JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
console.log(output)
const long = '这段长对白要读到最后。'.repeat(38) + '说完了。'
async function seed() {
  const raw = full + '那人呢？' + long
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '门口', raw })
  const read = () => send(studio + '/chapters/' + id)
  await button('剧本').click()
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) {
    await analyzeChapter(page, { id, api, send }, label)
  }
  const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saving).ok())
  await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'), null, { timeout: 6000 })
  const before = await read()
  assert.equal(before.understanding_unsaved, false)
  await open()
  if (await button('生成剧本').count() === 0) await button('剧本').click()
  await button('生成剧本').click()
  await button('按原稿生成候选').waitFor({ timeout: 3000 })
  await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  await button('按原文保留参与者未决并应用到本机稿').click()
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  await page.close()
}
const sizes = [
  [375, 768], [683, 384], [768, 800], [1024, 440], [390, 844],
  [767, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
]
async function check(width, height, theme, language) {
  const key = [width, height, theme, language].join('-')
  console.log(key)
  const page = await device({ viewport: { width, height }, hasTouch: true })
  await page.addInitScript(({ theme, language }) => {
    localStorage.setItem('jellyfish_appearance', theme)
    localStorage.setItem('jellyfish_language', language)
  }, { theme, language })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  try {
    const url = origin + '/projects/canvas-project?tab=chapters'
    await page.goto(url)
    await button(/新建章节|Create chapter/).tap()
    await field(/章节名称|Chapter name/).fill(key)
    await button(/^(剧本|Script)$/).tap()
    await button(/^(生成剧本|Generate script)$/i).waitFor()
    assert.ok(await button(/^(完成创建|Finish creating)$/i).isVisible())
    await page.goto(url)
    await button(/门口 · (编辑章节|Edit chapter)/).tap()
    await button(/^(剧本|Script)$/).tap()
    const nav = page.getByRole('combobox', { name: /场次导航|Scene navigation/ })
    await nav.selectOption({ index: 2 }, { timeout: 2500 })
    assert.ok(await field(/^(场头|Scene heading)$/).nth(1).evaluate(el => el === document.activeElement))
    const dialogue = field(/^(对白|Dialogue)$/)
    const original = '那人是谁？那人呢？' + long
    assert.equal(await dialogue.inputValue(), original)
    const pending = button(/参与者未决.*他开枪|Participant unresolved.*他开枪/)
    const fits = async () => {
      const overflow = await pending.evaluate(el => {
        const body = el.closest('.ant-drawer-body')
        return Array.from(body.querySelectorAll('*')).filter(row => row.getBoundingClientRect().right > body.getBoundingClientRect().right + 2)
          .map(row => [row.className, row.textContent.slice(0, 40)]).slice(0, 6)
      })
      assert.deepEqual(overflow, [])
    }
    await fits()
    if (key === "375-768-solid-en-US") await page.screenshot({ path: output + "/scene.png" })
    await pending.tap()
    assert.equal(await page.evaluate(() => document.activeElement.value), '他开枪。')
    await dialogue.fill(original + '手改')
    await dialogue.press('End')
    await dialogue.press('Shift+ArrowLeft')
    await button(/逐处出处 ·|Source links ·/).tap()
    const origins = page.getByRole('region', { name: /逐处出处|Source links/ })
    await origins.getByRole('button', { name: /查看动作出处|Show source for Action/ }).first().tap()
    await origins.getByText(/林渡和阿旧站在门边/).first().waitFor()
    await origins.getByRole('button', { name: /查看对白出处|Show source for Dialogue/ }).tap()
    await origins.locator('p').filter({ hasText: long }).first().waitFor()
    await button(/返回编辑位置|Resume editing/).press('Enter')
    assert.equal(await dialogue.evaluate(el => document.activeElement === el && el.value.slice(el.selectionStart, el.selectionEnd)), '改')
    await button(/局部重做|Revise selected content/).tap()
    const pane = page.getByRole('region', { name: /按现稿调整|Revise current draft/ })
    await pane.getByLabel(/铃响。/).check()
    await button(/按现稿生成候选|Generate from current draft/).tap()
    await button(/采用此项|Use proposed item/).tap()
    await fits()
    await button(/预览所选修改|Preview selected/).tap()
    await button(/应用所选到本机稿|Apply selection to local draft/).tap()
    assert.equal(await field(/^(动作|Action)$/).nth(3).inputValue(), '钟声响起。')
    assert.equal(await dialogue.inputValue(), original + '手改')
    assert.ok(await button(/^(保存|Save)$/).isEnabled())
    if (key === '1920-1080-mist-zh-CN') {
      await dialogue.focus()
      await dialogue.press('ArrowRight')
      await dialogue.press('Shift+ArrowLeft')
      await button('编辑原文').tap()
      await page.setViewportSize({ width: 375, height: 768 })
      await button('剧本').tap()
      await button('返回编辑位置').tap()
      assert.equal(await dialogue.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '改')
      await fits()
      await dialogue.press('ArrowRight')
      await page.waitForFunction(() => document.activeElement.scrollTop > 0, null, { timeout: 2000 })
      const saving = page.waitForResponse(r => r.url().includes('/chapters/') && r.request().method() === 'PATCH')
      await button('保存').tap()
      assert.ok((await saving).ok())
      await page.getByText('当前正式剧本', { exact: true }).waitFor()
      await page.setViewportSize({ width, height })
      await button('返回编辑位置').press('Enter')
      assert.equal(await dialogue.evaluate(el => document.activeElement === el && el.value), original + '手改')
      await fits()
    }
    console.log('PASS', key)
  } catch (error) {
    console.log((await page.locator('body').innerText()).slice(0, 1350))
    await page.screenshot({ path: output + '/failure.png' })
    throw error
  } finally { await page.close() }
}
try {
  await seed()
  for (const [w, h] of sizes) {
    for (const theme of ['solid', 'mist']) {
      for (const language of ['en-US', 'zh-CN']) await check(w, h, theme, language)
    }
  }
} finally { await cleanup() }
