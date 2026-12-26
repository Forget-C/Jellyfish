import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+\/jellyfish_check_/)
const { api, studio, browser, device, origin, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-49-', port: 16749, apiPort: 17749,
  env: { CANVAS_BROWSER_ANALYSIS: '{}', CANVAS_BROWSER_ANALYSIS_GATE: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_REWRITE: JSON.stringify({ '': { changes: [{ index: 0, text: '林渡转身。' }] } }) },
})
try {
  const context = await browser.newContext()
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  context.setDefaultTimeout(20000)
  const first = await context.newPage()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(first, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const { id } = await enterUnderstanding({ page: first, url, index: 2, title: '夜路', raw: '林渡停步。' })
  const path = studio + '/chapters/' + id
  const history = () => send(path + '/history')
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const field = (page, name) => page.getByRole('textbox', { name, exact: true })
  const action = page => field(page, '动作')
  const takeover = page => button(page, '接管编辑')
  const open = async page => {
    await page.goto(url)
    await button(page, /夜路 · 编辑章节/).click()
    await button(page, '剧本').click()
    await action(page).waitFor()
    return page
  }
  for (const name of ['剧本', '手动编写', '继续手写', '插入空场', '添加动作']) await button(first, name).click()
  await action(first).fill('林渡停步。')
  await button(first, '添加对白').click()
  await field(first, '对白').fill('等等！')
  await button(first, '新增剧本对象').click()
  await field(first, '对象名称').fill('守卫')
  const select = (page, name) => page.getByRole('combobox', { name, exact: true }).last()
  for (const name of ['甲', '乙']) {
    await button(first, '添加参与者').click()
    await select(first, '对应对象').selectOption({ label: '守卫 · 人工创作' })
    await field(first, '剧本称呼').last().fill(name)
  }
  await button(first, '保存').click()
  await first.getByText('当前正式剧本', { exact: true }).waitFor()
  const initial = await history()
  const contenders = await Promise.all([1, 2].map(async () => {
    const tab = await first.context().newPage()
    await tab.goto(url)
    await button(tab, /夜路 · 编辑章节/).click()
    await takeover(tab).waitFor()
    return tab
  }))

  // 延迟真实回执，接管后才交回原窗口。
  const received = Promise.withResolvers()
  const release = Promise.withResolvers()
  const endpoint = origin + '/api/v1/studio/chapters/' + id
  const patch = page => page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'PATCH')
  await first.route(endpoint, async route => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const response = await route.fetch()
    received.resolve(response)
    await release.promise
    await route.fulfill({ response })
  })
  const late = patch(first)
  late.catch(() => {})
  await action(first).fill('林渡回头。')
  await button(first, '保存').click()
  let winner
  try {
    assert.equal((await received.promise).status(), 200)
    await action(first).fill('旧窗继续写。')
    await Promise.all(contenders.map(tab => takeover(tab).evaluate(element => element.click())))
    await takeover(first).waitFor()
    await Promise.any(contenders.map(tab => tab.locator('textarea[id^="script-"]:not([readonly])').first().waitFor()))
    const writable = await Promise.all(contenders.map(async tab => await action(tab).count() && await action(tab).isEditable()))
    assert.equal(writable.filter(Boolean).length, 1)
    winner = contenders[writable.indexOf(true)]

    assert.equal(await action(first).isEditable(), false)
    assert.ok(await button(first, '保存').isDisabled())
    assert.equal(await action(first).inputValue(), '旧窗继续写。')
    assert.equal(await action(winner).inputValue(), '旧窗继续写。')
    await action(winner).fill('新窗继续写。')
  } finally { release.resolve() }
  assert.equal((await late).status(), 200)
  assert.equal(await action(first).inputValue(), '旧窗继续写。')
  await first.bringToFront()
  await action(first).selectText()
  assert.equal(await action(first).evaluate(n => n.value.slice(n.selectionStart, n.selectionEnd)), '旧窗继续写。')
  await winner.reload()
  assert.equal(await action(winner).inputValue(), '新窗继续写。')
  assert.equal((await history()).length, initial.length + 1)
  console.log('接管', id)
  const other = await open(await device())
  assert.equal(await action(other).inputValue(), '林渡回头。')
  await action(winner).fill('林渡回头。')
  const speaker = async (page, value) => {
    await page.getByText('对白详情', { exact: true }).click()
    await field(page, '说话人').fill(value)
  }
  await speaker(winner, '门内')
  await speaker(other, '门外')
  const save = async (page, expected) => {
    const result = patch(page)
    await button(page, '保存').click()
    const response = await result
    assert.equal(response.status(), expected, await response.text())
    return response.request().postDataJSON()
  }
  const accepted = await save(winner, 200)
  const rejected = await save(other, 409)
  assert.equal(accepted.expected_basis_version, rejected.expected_basis_version)
  await other.getByText('查看差异', { exact: true }).click()
  await other.getByText('剧本 · 原依据', { exact: true }).waitFor()
  const diff = await other.locator('details').filter({ hasText: '查看差异' }).innerText()
  assert.match(diff, /门内/)
  assert.match(diff, /门外/)
  assert.equal(await field(other, '说话人').inputValue(), '门外')
  const fresh = await open(await device())
  assert.equal(await field(fresh, '对白').inputValue(), '等等！')
  await fresh.getByText('对白详情', { exact: true }).click()
  assert.equal(await field(fresh, '说话人').inputValue(), '门内')
  assert.equal((await history()).length, initial.length + 2)
  console.log('同文不同说话人')
  await other.close()

  // 说话人和正文均不变，只改变对象引用。
  const reference = page => select(page, '引用参与者')
  await reference(winner).selectOption({ index: 1 })
  await reference(fresh).selectOption({ index: 2 })
  const picked = await save(winner, 200)
  const refused = await save(fresh, 409)
  assert.equal(picked.expected_basis_version, refused.expected_basis_version)
  await fresh.getByText('查看差异', { exact: true }).click()
  await fresh.getByText('剧本 · 原依据', { exact: true }).waitFor()
  assert.equal(await reference(fresh).evaluate(node => node.selectedIndex), 2)
  await fresh.close()
  const position = await open(await device())
  assert.equal(await reference(position).evaluate(node => node.selectedIndex), 1)
  assert.equal(await field(position, '对白').inputValue(), '等等！')
  await field(position, '参与位置').first().fill('门后')
  await field(winner, '参与位置').first().fill('桥上')
  await save(winner, 200)
  await save(position, 409)
  await position.getByText('查看差异', { exact: true }).click()
  const places = await position.locator('details').filter({ hasText: '查看差异' }).innerText()
  assert.match(places, /门后/)
  assert.match(places, /桥上/)
  await position.close()
  const reopened = await open(await device())
  assert.equal(await field(reopened, '参与位置').first().inputValue(), '桥上')
  assert.equal(await reference(reopened).evaluate(node => node.selectedIndex), 1)
  assert.equal((await history()).length, initial.length + 4)
  await reopened.close()
  console.log('同文不同参与者和位置')

  // 受控提供方已收到请求，此时再转交编辑权并改变选中项。
  const archived = await history()
  await button(winner, '局部重做').click()
  const pane = tab => tab.getByRole('region', { name: '按现稿调整' })
  await pane(winner).getByLabel('林渡回头。', { exact: false }).check()
  const taskResponse = winner.waitForResponse(r => r.url().endsWith('/analysis/tasks') && r.request().method() === 'POST')
  await button(winner, '按现稿生成候选').click()
  const task = (await (await taskResponse).json()).data.task_id
  const deadline = Date.now() + 12000
  while (!(await send(controls)).analysis_calls?.length) {
    assert.ok(Date.now() < deadline, '受控提供方未收到请求')
    await winner.waitForTimeout(100)
  }
  const next = await context.newPage()
  await next.goto(url)
  await button(next, /夜路 · 编辑章节/).click()
  await takeover(next).click()
  await takeover(winner).waitFor()
  await button(next, '取消分析').waitFor({ timeout: 5000 })
  await action(next).fill('林渡低头。')
  await writeFile(output + '/browser.ready', '')
  await button(next, '取消分析').waitFor({ state: 'hidden' })
  await pane(next).getByText(/林渡转身。/).waitFor({ timeout: 5000 })
  assert.ok(await button(next, '采用此项').isDisabled())
  assert.equal(await action(next).inputValue(), '林渡低头。')
  assert.equal(await action(winner).inputValue(), '林渡回头。')
  assert.equal((await send(controls)).analysis_calls.length, 1)
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/result')).status, 'succeeded')
  assert.deepEqual(await history(), archived)
  assert.equal((await send(path)).structured_script.scenes[0].items[0].text, '林渡回头。')
  console.log('迟到', task)
} finally {
  await cleanup()
}
