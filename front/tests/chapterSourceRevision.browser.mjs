import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-source-revision-', port: 16114, apiPort: 17114, env: {},
})
try {
  const page = await device()
  page.setDefaultTimeout(30000)
  const { send } = storyboardRequests(page)
  const tasks = []
  page.on('request', r => {
    if (r.method() === 'POST') tasks.push(r.url())
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const source = '天亮。\n林开门。\n他走了。\n鸟鸣。\n水静。\n船靠岸。\n夜深。'
  const chapter = await send(studio + '/chapters', {
    id: 'revision', project_id: 'canvas-project', index: 0, title: '改稿', raw_text: source,
  })
  const open = async text => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await button(/改稿 · 编辑章节/).click()
    assert.equal(await raw.inputValue(), text)
  }
  const save = async () => {
    const response = page.waitForResponse(r => r.url().endsWith('/chapters/revision') && r.request().method() === 'PATCH')
    await button('保存').click()
    const saved = await response
    assert.ok(saved.ok(), await saved.text())
    const current = await send(studio + '/chapters/' + chapter.id)
    assert.deepEqual((await saved.json()).data.source_explanations, current.source_explanations)
    return current
  }
  await open(source)
  for (const [i, quote] of ['他走了', '船靠岸'].entries()) {
    await raw.focus()
    await raw.evaluate((f, q) => f.setSelectionRange(f.value.indexOf(q), f.value.indexOf(q) + q.length), quote)
    await button('选段添加解释').click()
    await page.getByRole('textbox', { name: '解释' + (i + 1) + '内容' }).fill(i ? '泊船' : '离开')
    await button('确认此解释').click()
  }
  await save()
  await open(source)
  await raw.evaluate(f => { f.style.fontSize = '24px'; f.style.width = '90px' })
  assert.equal(await raw.inputValue(), source)
  const safe = button(/含义待核对.*泊船/)
  const accepted = button(/已确认.*离开/)
  await accepted.waitFor()
  const shifted = '序章。\n' + source
  await raw.fill(shifted)
  const pending = button(/含义待核对.*离开/)
  await pending.waitFor()
  await safe.waitFor()
  const moved = await save()
  assert.equal(moved.source_explanations[0].start, shifted.indexOf('他走了'))
  await open(shifted)
  for (const edit of ['“他走了”', '\n他走了', '他走了？', '鸟鸣。他走了']) {
    await raw.fill(shifted.replace('他走了', edit))
    await safe.waitFor()
    await button(/含义待核对.*离开/).click()
    await button('定位原文').click()
    assert.equal(await raw.evaluate(f => f.value.slice(f.selectionStart, f.selectionEnd)), '他走了')
    await raw.fill(shifted)
    await pending.waitFor()
    await pending.click()
  }
  await raw.fill(shifted.replace('林开门。\n他走了。', '他走了。\n林开门。'))
  await button(/含义待核对.*离开/).waitFor()
  await safe.waitFor()
  await raw.fill(shifted.replace('他走了', '他走了。他走了'))
  await button(/待定位.*离开/).waitFor()
  const rewrite = '荒城。\n'.repeat(80) + '鸟鸣。\n水静。\n船靠岸。\n夜深。'
  await raw.fill(rewrite)
  await safe.waitFor()
  const revised = await save()
  assert.equal(revised.source_explanations[0].excerpt, '他走了')
  await open(rewrite)
  await safe.waitFor()
  await button(/待定位.*离开/).click()
  await page.getByText('他走了', { exact: true }).waitFor()
  await button('重新选段 1').click()
  await raw.focus()
  await raw.evaluate(f => f.setSelectionRange(0, 2))
  await button('使用所选原文').click()
  await button('编辑解释 1').click()
  await button('确认此解释').click()
  await accepted.waitFor()
  assert.equal((await save()).source_explanations[0].excerpt, '荒城')
  await open(rewrite)
  await accepted.click()
  await button('移除解释').click()
  assert.deepEqual((await save()).source_explanations.map(n => n.text), ['泊船'])
  assert.deepEqual(tasks, [])
} finally {
  await cleanup()
}
