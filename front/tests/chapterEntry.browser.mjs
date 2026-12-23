import { openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-entry-', port: 16102, apiPort: 17102, env: {},
})
try {
  const page = await device({ permissions: ['clipboard-read', 'clipboard-write'] })
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab='
  const chapters = studio + '/chapters'
  await send(chapters, { id: 'empty', project_id: 'canvas-project', index: 0, title: '空章', raw_text: '原有画布依据' })
  const list = chapters + '/empty/canvases?project_id=canvas-project'
  const canvas = await send(list + '&request_id=' + crypto.randomUUID(), {}, 'POST')
  await send(chapters + '/empty', { raw_text: '' }, 'PATCH')
  const before = await send(list)
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const title = page.getByRole('textbox', { name: '章节名称' })
  const source = '林渡走来，他坐下。'
  const endpoint = chapters + '/short'
  await send(chapters, {
    id: 'short', project_id: 'canvas-project', index: 1, title: '短篇', raw_text: source,
    summary: '旧摘要', condensed_text: '精简稿',
    source_classifications: [{ id: 'story', start: 0, end: source.length, excerpt: source, category: '剧情正文' }],
  })
  const initial = await send(endpoint)
  const posts = []
  page.on('request', r => {
    if (r.method() === 'POST' && !r.url().endsWith('/chapters/short/identity-preview')) posts.push(r.url())
  })
  await page.goto(url + 'dashboard')
  await button('短篇').click()
  await button(/第 .*章 · 短篇/).click()
  assert.equal(await raw.inputValue(), source)
  assert.equal(await button('编辑原文').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByText(/从创意开始|续写/).count(), 0)
  assert.deepEqual(await send(endpoint), initial)
  await title.fill('短篇改名')
  const save = async expected => {
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    const current = await send(endpoint)
    assert.equal(current.title, '短篇改名')
    assert.equal(current.raw_text, expected)
    assert.equal(current.condensed_text, initial.condensed_text)
    assert.equal(current.summary, initial.summary)
    await page.goto(url + 'chapters')
    await button(/短篇改名 · 编辑章节/).click()
    assert.equal(await raw.inputValue(), expected)
  }
  await save(source)
  await raw.focus()
  await raw.evaluate(field => field.setSelectionRange(field.value.length, field.value.length))
  await page.keyboard.insertText('雨停了。')
  await button('原文理解').click()
  const marks = page.getByRole('checkbox', { name: '显示分类标记' })
  await marks.check()
  await raw.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+c')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), source + '雨停了。')
  await marks.uncheck()
  await button('编辑原文').click()
  await raw.focus()
  await page.keyboard.press('ControlOrMeta+z')
  assert.equal(await raw.inputValue(), source)
  await raw.evaluate(field => field.setSelectionRange(field.value.length, field.value.length))
  await page.keyboard.insertText('天亮了。')
  await save(source + '天亮了。')
  assert.deepEqual(posts, [])
  await page.goto(url + 'chapters')
  await page.getByRole('row').filter({ hasText: '空章' }).getByRole('button', { name: '画布', exact: true }).click()
  await page.getByText('画布 · 空章').waitFor()
  await page.getByText(canvas.document.name, { exact: true }).first().waitFor()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '新建独立画布（不关联章节）' }).click({ timeout: 3000 })
  await page.waitForURL(/\/canvases\/[^/]+$/)
  await page.getByLabel('生成画布视口').waitFor()
  await openCardList(page)
  await button('文本卡').click()
  await button('保存画布').click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  const saved = await send(studio + '/generation-canvases/' + new URL(page.url()).pathname.split('/').at(-1))
  assert.equal(saved.document.cards.length, 1)
  assert.equal((await send(chapters + '/empty')).raw_text, '')
  assert.deepEqual(await send(list), before)
} finally {
  await cleanup()
}
