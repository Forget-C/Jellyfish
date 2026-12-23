import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 同一浏览器保留真实旧稿，由另一端通过公开接口删除和同号重建。
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's02d65-', port: 19265, apiPort: 18265, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const chapter = { id: crypto.randomUUID(), project_id: 'canvas-project', title: '同名', index: 1, raw_text: '原文' }
  const create = () => send(studio + '/chapters', chapter)
  await create()
  const edit = async () => {
    await page.goto(url)
    await button(/同名 · 编辑章节/).click()
    await raw.waitFor()
  }
  await edit()
  await raw.fill('第一份手稿')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await send(studio + '/chapters/' + chapter.id, null, 'DELETE')
  await create()
  await edit()
  assert.equal(await raw.inputValue(), '原文')
  const start = async () => {
    await page.goto(url)
    await button(/新建章节/).click()
    await raw.waitFor()
  }
  await start()
  await raw.fill('新建稿手写输入')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await send(studio + '/projects/canvas-project', null, 'DELETE')
  await send(studio + '/projects', { id: 'canvas-project', name: '文本流画布项目', style: '真人都市' })
  await start()
  assert.equal(await button(/续写 · 新建稿手写输入/).count(), 0)
  await raw.fill('新项目的独立内容')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await start()
  await button(/续写 · 新项目的独立内容/).click()
  assert.equal(await raw.inputValue(), '新项目的独立内容')
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  const closed = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.includes(':closed:')))
  assert.equal((await closed()).length, 1)
  await send(controls, { subject: ['other', 'admin'] })
  await page.goto(url)
  await page.getByText('项目不存在', { exact: true }).waitFor()
  assert.equal((await closed()).length, 1)
  await send(controls, { subject: ['default', 'admin'] })
  await page.goto(origin + '/projects')
  await button('删除 文本流画布项目').click()
  const dialog = page.getByRole('dialog', { name: '删除项目' })
  await dialog.getByRole('button', { name: /^删\s*除$/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await closed(), [])
} finally {
  await cleanup()
}
