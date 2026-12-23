import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'project-access-', port: 19218, apiPort: 18218, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const list = origin + '/projects'
  await page.goto(list)
  await page.getByRole('button', { name: /新建项目/ }).click()
  const create = page.getByRole('dialog', { name: '新建短剧项目' })
  await create.getByRole('textbox', { name: /项目名称/ }).fill('仅原租户可见')
  await create.getByRole('button', { name: '创建并进入' }).click()
  await page.waitForURL(url => url.pathname.startsWith('/projects/'))
  const project = new URL(page.url()).pathname
  await page.goto(origin + project + '?tab=settings')
  await page.getByRole('textbox', { name: '项目名称' }).fill('仅原租户改名')
  const saved = page.waitForResponse(r => r.request().method() === 'PATCH')
  await page.getByRole('button', { name: /保\s*存$/ }).click()
  assert.equal((await saved).status(), 200)

  await send(controls, { subject: ['default', 'reader'] })
  await page.reload()
  const name = page.getByRole('textbox', { name: '项目名称' })
  await name.waitFor()
  assert.equal(await name.inputValue(), '仅原租户改名')
  await name.fill('无权改名')
  const denied = page.waitForResponse(r => r.request().method() === 'PATCH')
  await page.getByRole('button', { name: /保\s*存$/ }).click()
  assert.equal((await denied).status(), 403)
  await page.reload()
  await name.waitFor()
  assert.equal(await name.inputValue(), '仅原租户改名')

  await send(controls, { subject: ['other', 'admin'] })
  const requested = []
  page.on('request', r => {
    if (r.url().includes('/studio/chapters')) requested.push(r.url())
  })
  await page.goto(origin + project + '?tab=chapters')
  await page.getByText('项目不存在', { exact: true }).waitFor()
  assert.doesNotMatch(await page.title(), /仅原租户/)
  assert.deepEqual(requested, [])
  await send(controls, { subject: ['default', 'admin'] })
  await page.goto(list)
  await page.getByRole('button', { name: '删除 仅原租户改名' }).click()
  const dialog = page.getByRole('dialog', { name: '删除项目' })
  await dialog.getByRole('button', { name: /^删\s*除$/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.goto(origin + project + '?tab=settings')
  await page.getByText('项目不存在', { exact: true }).waitFor()
} finally {
  await cleanup()
}
