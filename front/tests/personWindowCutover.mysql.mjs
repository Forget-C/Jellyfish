import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { storyboardRequests } from './browser-runtime.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
const start = phase => (phase === 'before' ? old.storyRuntime : storyRuntime)({
  prefix: 's05a5-t12-', port: 25412, apiPort: 26412,
  env: { PORTRAIT_CUTOVER: phase, CHAPTER_IDENTITY_TEST: '1' },
})
// 两个旧窗口独立于服务生命周期。关闭开发服务器热更新，保留实际旧页面直到人工刷新。
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
let runtime
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await context.routeWebSocket('**/*', () => {})
  const editor = await context.newPage()
  const publish = await context.newPage()
  runtime = await start('before')
  const { studio, origin } = runtime
  const { send } = storyboardRequests(editor)
  const id = crypto.randomUUID()
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '甲', style: '真人都市' })
  const role = studio + '/entities/character/' + id
  await send(studio + '/entities/character', { id, project_id, name: '林渡', description: '旧设定' })
  const upload = await editor.request.post(studio + '/files/upload', { multipart: {
    project_id, file: { name: 'role.png', mimeType: 'image/png', buffer: await editor.screenshot() },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  await send(role + '/images', { file_id, view_angle: 'FRONT' })
  const link = origin + '/projects/' + project_id + '/roles/' + id + '/edit'
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  await publish.goto(link)
  await button(publish, '进入资产库').click()
  await publish.getByLabel('副本名称').fill('旧窗口副本')
  await publish.getByAltText(/^入库图片 /).first().waitFor()
  await editor.goto(link)
  const text = editor.getByRole('textbox', { name: '角色设定', exact: true })
  await text.filter({ hasText: '旧设定' }).waitFor()
  await text.fill('本机未提交设定')
  await editor.waitForFunction(() => Object.values(localStorage).some(value => value.includes('本机未提交设定')))
  await runtime.cleanup()
  runtime = null
  migratePortraitFixture()
  runtime = await start('resume')
  const read = () => Promise.all([send(role), send(role + '/images'), send(studio + '/entities/actor'),
    send(runtime.api + '/api/v1/film/tasks?project_id=' + project_id)])
  const before = await read()
  const rejected = publish.waitForResponse(r => r.url().endsWith('/publish-to-library'))
  await button(publish, '确认入库').press('Enter')
  assert.equal((await rejected).status(), 409)
  await publish.getByText(/请从项目演员入库/).first().waitFor()
  assert.equal(await publish.getByLabel('副本名称').inputValue(), '旧窗口副本')
  await editor.reload()
  await button(editor, '恢复本机草稿').tap()
  await text.filter({ hasText: '本机未提交设定' }).waitFor()
  assert.equal(editor.url(), link)
  assert.equal(await button(editor, '进入资产库').count(), 0)
  await button(editor, '默认演员 · 未选角').press('Enter')
  await button(editor, '智能创建演员').waitFor()
  assert.deepEqual(await read(), before)
  process.stdout.write(JSON.stringify({ project_id, id, file_id }) + '\n')
} finally {
  await browser.close()
  await runtime?.cleanup()
}
