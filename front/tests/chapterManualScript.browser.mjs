import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'

const { origin, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-manual-script-', port: 16701, apiPort: 17701, env: {},
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const open = async target => {
    await target.goto(url)
    await target.getByRole('button', { name: /雨夜 · 编辑章节/ }).click()
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await field('章节名称').fill('雨夜')
  const id = await createChapter(page, false)
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url())
  })
  await open(page)
  assert.equal(await button('编辑原文').getAttribute('aria-pressed'), 'true')
  await button('故事理解').click()
  await open(page)
  assert.equal(await button('故事理解').getAttribute('aria-pressed'), 'true')
  await button('剧本').click()
  await button('生成剧本').waitFor()
  await button('手动编写').click()
  await page.getByText(/逐场维护参与者、动作、对白/).waitFor()
  await button('前往原文').waitFor()
  await button('继续手写').click()
  await page.getByText(/不会回写原文/).waitFor()
  await button('插入空场').click()
  await field('场头').fill('车站 · 夜')
  await page.reload()
  assert.equal(await field('场头').inputValue(), '车站 · 夜')
  await button('添加动作').click()
  await field('动作').fill('林渡合上伞。')
  await open(page)
  assert.equal(await field('动作').inputValue(), '林渡合上伞。')
  assert.equal(await button('继续手写').count(), 0)
  assert.deepEqual(writes, [])
  assert.equal((await send(studio + '/chapters/' + id + '/history')).length, 1)
  await page.close()
  const other = await device()
  await open(other)
  await other.getByRole('button', { name: '剧本', exact: true }).click()
  await other.getByRole('button', { name: '手动编写' }).waitFor()
  assert.equal(await other.getByRole('textbox', { name: '场头' }).count(), 0)
  const otherButton = name => other.getByRole('button', { name, exact: true })
  await otherButton('生成剧本').click()
  await other.getByRole('textbox', { name: '章节原文' }).fill('雨落在站台。')
  await otherButton('剧本').click()
  await otherButton('手动编写').click()
  await otherButton('从原文生成').click()
  assert.equal(await otherButton('故事理解').getAttribute('aria-pressed'), 'true')
} finally {
  await cleanup()
}
