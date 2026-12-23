import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'direct-explanations-', port: 16116, apiPort: 17116, env: {},
})
try {
  const page = await device({ permissions: ['clipboard-read', 'clipboard-write'] })
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const source = '🌙姐，等我。\n灯暗了。\n姐，等我。'
  const confirm = async (index, text) => {
    await field('解释' + index + '内容').fill(text)
    await button('确认此解释').click()
    await button(new RegExp('已确认.*' + text)).waitFor()
  }
  const open = async title => {
    await page.goto(url)
    await button(new RegExp(title + ' · 编辑章节')).click()
    assert.equal(await raw.inputValue(), source)
  }
  const save = async id => {
    const result = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    const response = await result
    assert.ok(response.ok(), await response.text())
    const current = await send(studio + '/chapters/' + id)
    assert.equal(current.raw_text, source)
    assert.deepEqual((await response.json()).data.source_explanations, current.source_explanations)
    return current.source_explanations
  }
  for (const title of ['已有章节内容', '从创意开始', '旧章']) {
    const existing = title === '旧章'
    let id
    if (existing) {
      id = (await send(studio + '/chapters', {
        id: 'existing', project_id: 'canvas-project', index: 9, title, raw_text: source,
      })).id
      await open(title)
    } else {
      await page.goto(url)
      await button(/新建章节/).click()
      await page.getByRole('radio', { name: title }).check()
      await field('章节名称').fill(title)
      if (title === '从创意开始') await field('最初创意').fill('月夜')
      await raw.fill(source)
    }
    await raw.focus()
    await raw.evaluate(f => f.setSelectionRange(13, 18))
    await button('选段添加解释').click()
    await field('解释1内容').waitFor()
    assert.ok(await page.getByText(/补写剧情请修改正文.*路线、站位、遮挡和机位/).isVisible())
    await confirm(1, '姐是尊称')
    await raw.selectText()
    await button('选段添加解释').click()
    await confirm(2, '全篇是弟弟的回忆')
    if (existing) await save(id)
    else {
      const result = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
      await button('创建并继续').click()
      if (title === '从创意开始') await button('确认创建').click()
      id = (await (await result).json()).data.id
      await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
    }
    const before = (await send(studio + '/chapters/' + id)).source_explanations
    assert.deepEqual(before.map(n => [n.excerpt, n.text]), [['姐，等我。', '姐是尊称'], ['', '全篇是弟弟的回忆']])
    assert.equal(before[0].start, 12)
    await open(title)
    await button(/第 2 处.*已确认.*姐是尊称/).click()
    await button('定位原文').press('Enter')
    assert.deepEqual(await raw.evaluate(f => [f.selectionStart, f.selectionEnd]), [13, 18])
    await page.keyboard.press('ControlOrMeta+c')
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '姐，等我。')
    await button('编辑解释 2').click()
    await confirm(2, '结尾有意留白')
    await button('编辑解释 1').click()
    await confirm(1, '姐是昵称')
    const edited = await save(id)
    assert.deepEqual(edited, [{ ...before[0], text: '姐是昵称' }, { ...before[1], text: '结尾有意留白' }])
    await open(title)
    await button(/全章.*已确认.*结尾有意留白/).click()
    await button('移除解释').click()
    assert.deepEqual(await save(id), [edited[0]])
    await open(title)
    await button(/第 2 处.*已确认.*姐是昵称/).click()
    await button('移除解释').click()
    assert.deepEqual(await save(id), [])
  }
} finally {
  await cleanup()
}
