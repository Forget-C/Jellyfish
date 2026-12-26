import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const languages = process.argv.slice(2)
if (!languages.length) languages.push('en-US', 'zh-CN')
assert.ok(languages.every(language => ['en-US', 'zh-CN'].includes(language)))
const offset = languages[0] === 'zh-CN' ? 1 : 0
const sizes = [
  [375, 768], [683, 384], [768, 800], [1024, 440], [390, 844],
  [767, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
]
const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-layout-', port: 17669 + offset, apiPort: 18669 + offset,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
async function run() {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  console.log(output)
  for (const language of languages) {
    for (const [width, height] of sizes) {
      for (const theme of ['solid', 'mist']) await check({ send, path, url, controls, width, height, theme, language })
    }
  }
  const received = await send(controls)
  assert.deepEqual(received.media_calls, [])
  assert.equal(received.direction_calls.length, sizes.length * languages.length * 4)
  console.log(id, received.direction_calls.length, 'text requests, no media')
}

async function check({ send, path, url, controls, width, height, theme, language }) {
  const key = [width, height, theme, language].join('-')
  console.log('START', key)
  const name = key + 'Morning'.repeat(9)
  const long = '薄雾漫过空院。'.repeat(45) + '末尾车门打开。'
  const scenes = [
    { id: 'yard', location: '空院', items: [{ id: 'mist', kind: 'action', text: long }] },
    { id: 'later', items: [{ id: 'end', kind: 'action', text: name }] },
  ]
  await send(path, { structured_script: { scenes } }, 'PATCH')
  const page = await device({ viewport: { width, height }, hasTouch: true })
  page.setDefaultTimeout(7000)
  await page.addInitScript(({ theme, language }) => {
    localStorage.setItem('jellyfish_appearance', theme)
    localStorage.setItem('jellyfish_language', language)
  }, { theme, language })
  const role = (kind, name) => page.getByRole(kind, { name, exact: true })
  const tap = name => role('button', name).tap()
  const field = name => role('textbox', name)
  const select = (name, value) => role('combobox', name).selectOption(value)
  const fits = async () => {
    const bad = await page.getByRole('dialog').last().evaluate(el =>
      [...el.querySelectorAll('button,summary,strong,p,label,textarea,input,select')].filter(row => {
        const rect = row.getBoundingClientRect()
        return rect.width && (rect.left < -1 || rect.right > innerWidth + 1)
      }).map(row => [row.tagName, row.textContent.slice(0, 45), row.getBoundingClientRect().right]).slice(0,10))
    assert.deepEqual(bad, [])
  }
  try {
    await page.goto(url)
    await page.getByRole('row').filter({ hasText: '清晨' }).getByRole('button', { name: /^(画布|canvases)$/ }).tap()
    await tap(/^(新建拍摄方案|New shooting plan)$/)
    assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
    const title = field(/^(方案名称|Plan name)$/)
    await title.fill(name)
    await page.getByText(/^(方案已保存|Plan saved)$/).waitFor()
    await fits()
    const object = field(/^(制作对象名称|Production object name)$/)
    await object.fill('录音机')
    await select(/^(适用场次|Applies to)$/, 'later')
    await tap(/^(添加制作对象|Add production object)$/)
    await page.getByText('录音机', { exact: true }).first().waitFor()
    const edit = /^(编辑导演决定|Edit director’s decisions)$/
    const text = field(/^(决定内容|Decision text)$/)
    const scope = /^(决定范围|Decision scope)$/
    const save = async value => {
      await text.fill(value)
      await tap(/^(保存并采用|Save and adopt)$/)
      await role('button', edit).waitFor()
    }
    await tap(edit)
    await save('保留清晨的空寂')
    await tap(edit)
    await select(scope, 'yard')
    await role('checkbox', /^(共用至第 2 场|Share with scene 2)$/).check()
    await fits()
    await save('只用窗外冷光')
    await tap(edit)
    await select(scope, 'later')
    await field(/^(例外原因|Reason for exception)$/).fill('梦境' + name)
    await save('改用暖光')
    await tap(/^(编辑摄影方向|Edit cinematography)$/)
    await select(/^(摄影场次|Scene for cinematography)$/, 'later')
    await fits()
    const full = page.getByText(long, { exact: true }).first()
    await full.scrollIntoViewIfNeeded()
    assert.ok(await full.evaluate(el => el.scrollHeight <= el.clientHeight + 1))
    await page.setViewportSize({ width: width < 768 ? 1024 : 375, height })
    await fits()
    await page.setViewportSize({ width, height })
    assert.equal(await role('combobox', /^(摄影场次|Scene for cinematography)$/).inputValue(), 'later')
    await tap(language === 'en-US' ? 'Choose collaboration scope' : '选择协作范围')
    await send(controls, { report_mode: 'hold-team' })
    const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await tap(language === 'en-US' ? 'Authorize combined design' : '授权组合设计')
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    // 触控先把下方编辑框带入视口，再测任务回执是否移动当前输入。
    await object.tap()
    await object.fill('尚未提交的录音笔')
    await page.keyboard.press('Shift+ArrowLeft')
    const selection = () => object.evaluate(el => [el === document.activeElement, el.value, el.selectionStart, el.selectionEnd, el.getBoundingClientRect().top])
    const before = await selection()
    assert.ok(before[4] >= 0 && before[4] < height)
    await send(controls, { report_mode: 'partial-team' })
    await page.getByText(/^(专业设计有更新|Design update)$/).first().waitFor({ timeout: 10000 })
    assert.deepEqual(await selection(), before)
    const read = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(read.status, 'succeeded')
    assert.equal(read.result.parts.art.status, 'candidate')
    assert.ok(before[0] && before[3] > before[2])
    assert.ok(JSON.stringify((await send(controls)).direction_calls.at(-1)).includes('末尾车门打开'))
    await fits()
    const back = /^(返回画布列表|Back to canvas list)$/
    await tap(back)
    const listed = role('button', name)
    await listed.waitFor()
    assert.ok(await listed.getByText(name, { exact: true }).evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await fits()
    await role('button', /^(返回|Back)$/).tap({ timeout: 3000 })
    scenes[1].items[0].text = '车门再次打开。'
    await send(path, { structured_script: { scenes } }, 'PATCH')
    await tap(/清晨 · (编辑章节|Edit chapter)/)
    await tap(/^(剧本|Script)$/)
    await select(/^(场次导航|Scene navigation)$/, 'later')
    await tap(/^(查看画布|View canvases)$/)
    await tap(name)
    await page.getByText(/^(核对剧本差异|Compare scripts)$/).tap()
    await page.getByText(/车门再次打开。/).first().waitFor()
    await fits()
    await tap(back)
    await tap(new RegExp('^(复制方案|Copy plan) ' + name + '$'))
    const copy = role('dialog', /^(复制拍摄方案|Copy shooting plan)$/)
    await copy.getByLabel(/^(副本名称|Copy name)$/).fill(key)
    await copy.getByLabel(/^(沿用原方案剧本和拍摄范围|Use the same script and shooting scope)$/).check()
    await copy.getByLabel(/^(导演阐述|Director’s statement)$/).check()
    await copy.getByLabel(/^(专业设计|Production design)$/).check()
    await fits()
    const create = role('button', /^(创建副本|Create copy)$/)
    await create.focus()
    await page.keyboard.press('Enter')
    await page.getByText('改用暖光', { exact: true }).first().waitFor()
    assert.equal(await title.inputValue(), key)
    await tap(back)
    await tap(/^(返回|Back)$/)
    const heading = field(/^(场头|Scene heading)$/).nth(1)
    await heading.waitFor()
    assert.ok(await heading.evaluate(el => el === document.activeElement))
    const copies = await send(path + '/shooting-plans')
    const copyId = copies.find(plan => plan.name === key).id
    const persisted = await send(path + '/shooting-plans/' + copyId)
    assert.equal(persisted.direction.decisions.later, '改用暖光')
    assert.equal(persisted.direction.shared[0].text, '只用窗外冷光')
    assert.ok(!persisted.production_objects.some(row => row.name === '录音机'))
    console.log('PASS', key, task, copyId, 'chapters/list/preparation/objects/shared/exception/camera/feedback/script/diff/copy/return')
  } catch (error) {
    console.log((await page.locator('body').innerText()).slice(-1800))
    await page.screenshot({ path: output + '/' + key + '.png' })
    throw error
  } finally { await page.close() }
}

try { await run() } finally { await cleanup() }
