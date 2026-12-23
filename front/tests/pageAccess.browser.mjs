import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 只变更隔离服务的主体和项目资格，页面保持打开，所有业务响应来自公开接口。
const { api, origin, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'page-access-', port: 19264, apiPort: 18264, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  await send(studio + '/chapters', { project_id: project, id, index: 0, title: '航行记录', raw_text: '正式正文' })
  const url = origin + '/projects/' + project + '?tab=chapters&edit=' + id
  await page.goto(origin + '/projects?q=local-search')
  await page.getByText('暂无项目，点击「新建项目」开始').or(page.getByText('没有匹配的项目')).first().waitFor()
  const projectsLink = page.getByRole('navigation', { name: '主导航' }).locator('a[href^="/projects"]')
  await page.goto(url)
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  await page.locator('nav a[href*="local-search"]').first().waitFor()
  await raw.fill('本人尚未保存的续写')
  await page.getByText(/已暂存到本浏览器/).first().waitFor()
  const resume = async options => {
    await send(controls, { subject: ['default', 'admin'], ...options })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  await resume({ read_only: true })
  await page.waitForFunction(() => document.querySelector('[aria-label="章节原文"]')?.readOnly, null, { timeout: 5000 })
  assert.equal(await raw.inputValue(), '本人尚未保存的续写')
  assert.ok(await page.getByRole('button', { name: '保存', exact: true }).isDisabled())
  await resume({ denied_projects: [project] })
  await raw.waitFor({ state: 'hidden', timeout: 5000 })
  assert.doesNotMatch(await page.locator('body').innerText(), /航行记录|正式正文|尚未保存/)
  await resume({})
  await raw.waitFor()
  assert.equal(await raw.inputValue(), '本人尚未保存的续写')
  await resume({ subject: null })
  await page.getByText('暂时无法核实资格，本机输入已保留。').waitFor({ timeout: 4000 })
  assert.equal(await raw.inputValue(), '本人尚未保存的续写')
  await resume({})
  await page.getByText('暂时无法核实资格，本机输入已保留。').waitFor({ state: 'hidden' })
  const history = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/chapters/' + id + '/history*', async route => {
    const response = await route.fetch()
    history.resolve(response.status())
    await release.promise
    await route.fulfill({ response })
  }, { times: 1 })
  await page.getByRole('button', { name: '版本历史' }).click()
  assert.equal(await history.promise, 200)
  await resume({ subject: ['default', 'other'] })
  await page.getByText('当前身份已改变，请重新进入工作区。').waitFor()
  release.resolve()
  await raw.waitFor({ state: 'hidden' })
  assert.doesNotMatch(await page.locator('body').innerText(), /航行记录|正式正文|尚未保存/)
  await page.goto(url)
  await raw.waitFor()
  assert.equal(await raw.inputValue(), '正式正文')
  assert.equal(await projectsLink.getAttribute('href'), '/projects')
  await raw.fill('另一位成员的草稿')
  await send(controls, { subject: ['default', 'other'], denied_projects: [project] })
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText('当前项目不可访问，已保留本机稿。').waitFor({ timeout: 4000 })
  await resume({ subject: ['default', 'other'] })
  await raw.waitFor()
  assert.equal(await raw.inputValue(), '另一位成员的草稿')
  await resume({ subject: ['next', 'other'] })
  await page.getByText('当前身份已改变，请重新进入工作区。').waitFor()
  assert.equal(await raw.count(), 0)
  await send(controls, { subject: ['default', 'admin'] })
  await page.goto(url)
  await raw.waitFor()
  assert.equal(await raw.inputValue(), '本人尚未保存的续写')
  await resume({ membership_invalid: true })
  await page.getByText('当前身份已失效。').waitFor()
  assert.equal(await raw.count(), 0)
  // 同一浏览器保留发起结果未知的原命令。另一个操作者不能核实或重发。
  await send(controls, { subject: ['default', 'admin'] })
  const draft = crypto.randomUUID()
  await send(studio + '/chapters/' + id + '/storyboard-drafts/' + draft + '?project_id=' + project, {
    revision: 0, name: '独立方案', stage: 'configure',
    source_version: createHash('sha256').update('正式正文').digest('hex'),
    scenes: [{ id: 'first', title: '开场', span: { start: 0, end: 4 } }],
  }, 'PUT')
  const storyboard = origin + '/projects/' + project + '?tab=chapters&canvases=' + id + '&draft=' + draft
  await page.goto(storyboard)
  const generate = page.getByRole('button', { name: '生成分镜（1 场）', exact: true })
  await page.route('**/storyboard-drafts/*/generate?*', route => route.abort(), { times: 1 })
  await generate.click()
  const verify = page.getByRole('button', { name: '核实发起结果' })
  await verify.waitFor()
  await send(controls, { subject: ['default', 'other'] })
  await page.reload()
  await generate.or(verify).first().waitFor()
  assert.equal(await verify.count(), 0)
  await send(controls, { subject: ['default', 'admin'] })
  await page.reload()
  await verify.waitFor()
} finally {
  await cleanup()
}
