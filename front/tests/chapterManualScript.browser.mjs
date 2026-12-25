import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'

const { origin, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-manual-script-', port: 16704, apiPort: 17704, env: {},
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
  assert.equal(await button('保存').isEnabled(), true)
  await button('保存').click()
  await page.getByText(/请先正式保存章节原文或故事设定/).waitFor()
  await page.close()
  const other = await device()
  await open(other)
  await other.getByRole('button', { name: '剧本', exact: true }).click()
  await other.getByRole('button', { name: '手动编写' }).waitFor()
  assert.equal(await other.getByRole('textbox', { name: '场头' }).count(), 0)
  const updates = []
  other.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') updates.push(request.url())
  })
  const otherButton = name => other.getByRole('button', { name, exact: true })
  await otherButton('生成剧本').click()
  await other.getByRole('textbox', { name: '章节原文' }).fill('雨落在站台。')
  await otherButton('剧本').click()
  await otherButton('手动编写').click()
  await otherButton('从原文生成').click()
  assert.equal(await otherButton('故事理解').getAttribute('aria-pressed'), 'true')
  const setting = '人物设定：林渡，车站值班员。'
  await otherButton('编辑原文').click()
  await other.getByRole('textbox', { name: '章节原文' }).fill(setting)
  await otherButton('保存').click()
  await other.getByText('章节已保存').waitFor()
  await otherButton('剧本').click()
  await otherButton('手动编写').click()
  await otherButton('继续手写').click()
  await otherButton('保存').click()
  await other.getByText(/至少添加一场/).waitFor()
  await otherButton('插入空场').click()
  await other.getByRole('textbox', { name: '场头' }).fill('车站 · 夜')
  await otherButton('保存').click()
  await other.getByText(/请补齐或移除空场/).waitFor()
  await otherButton('添加动作').click()
  const action = other.getByRole('textbox', { name: '动作', exact: true })
  await action.fill('林渡合上伞。')
  await otherButton('保存').click()
  await other.getByText('当前正式剧本', { exact: true }).waitFor()
  await action.fill('林渡打开伞。')
  await otherButton('保存').click()
  await other.getByText('当前正式剧本', { exact: true }).waitFor()
  await action.fill(' ')
  await otherButton('保存').click()
  await other.getByText(/请补齐或移除空场/).waitFor()
  await other.reload()
  assert.equal(await action.inputValue(), ' ')
  const reader = await device()
  await open(reader)
  await reader.getByRole('button', { name: '剧本', exact: true }).click()
  assert.equal(await reader.getByRole('textbox', { name: '动作', exact: true }).inputValue(), '林渡打开伞。')
  await reader.getByText('人工创作', { exact: true }).waitFor()
  await reader.getByRole('dialog').getByText(setting, { exact: true }).waitFor()
  const path = studio + '/chapters/' + id
  const read = storyboardRequests(reader).send
  const current = await read(path)
  const [scene] = current.structured_script.scenes
  for (const invalid of [
    { scenes: [] }, { scenes: [scene, scene] }, { scenes: [{ ...scene, items: [] }] },
    { scenes: [{ ...scene, items: [{ ...scene.items[0], text: '   ' }] }] },
    { scenes: [scene], source_text: '替换正式设定' },
  ]) {
    const rejected = await reader.request.patch(path, { data: {
      expected_basis_version: current.basis_version, structured_script: invalid,
    } })
    assert.equal(rejected.status(), 422)
  }
  assert.deepEqual((await read(path)).structured_script, current.structured_script)
  const history = await read(path + '/history')
  assert.deepEqual(updates, Array(3).fill(origin + '/api/v1/studio/chapters/' + id))
  assert.equal(history.length, 4)
  assert.equal(history[0].raw_text, setting)
  assert.equal(history[0].structured_script.source_text, setting)
  assert.equal(history[1].structured_script.scenes[0].items[0].text, '林渡合上伞。')
} finally {
  await cleanup()
}
