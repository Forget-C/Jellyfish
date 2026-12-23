import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4903, 8903]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-story-', port: 4903, apiPort: 8903,
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-identities'
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  await page.getByText('尚无故事身份').waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByLabel(name, { exact: true })
  const save = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST', { timeout: 20000 }),
      button('保存设定').click({ timeout: 5000 }),
    ])
    const receipt = (await response.json()).data
    assert.deepEqual(await send(path + '/' + receipt.id), receipt)
    await page.getByText(receipt.id, { exact: true }).waitFor()
    return receipt
  }
  await button('新建身份').click()
  await field('显示名称').fill('桥上陌生人')
  await field('辨识说明').fill('蓝衣')
  await field('简要设定').fill('渡船掌舵人')
  await field('经历').fill('出海\n返乡')
  await field('长期特征').fill('左撇子')
  const original = await save()
  assert.equal(original.attributes.kind, null)
  await field('显示名称').fill('林渡')
  await button('新建身份').click()
  await button('取消，继续编辑').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await field('显示名称').inputValue(), '林渡')
  const renamed = await save()
  assert.equal(renamed.id, original.id)
  await page.getByText('已保存的创作者决定').click()
  await button(original.request_id).first().click()
  await page.getByText('显示名称 · 桥上陌生人').waitFor()
  await button('新建身份').click()
  await field('显示名称').fill('林渡')
  await field('辨识说明').fill('红衣')
  await field('类型').selectOption('other')
  await button('保存设定').click()
  await page.getByRole('alert').first().waitFor()
  assert.equal(await field('辨识说明').inputValue(), '红衣')
  assert.equal((await send(path)).items.length, 1)
  await field('类型').selectOption('person')
  const second = await save()
  assert.notEqual(second.id, original.id)
  assert.equal((await send(path)).items.length, 2)
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(page.url())
  await reopened.getByRole('button', { name: /林渡.*蓝衣/ }).click()
  assert.equal(await reopened.getByLabel('经历', { exact: true }).inputValue(), '出海\n返乡')
  await reopened.getByText(original.id, { exact: true }).waitFor()
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const old = await project()
  const chapter = await send('/chapters', { id: crypto.randomUUID(), project_id: old, index: 1, title: '渡口',
    request_id: crypto.randomUUID(), raw_text: '林渡归来。', summary: '旧摘要', source_classifications: [
      { id: 'c1', start: 0, end: 5, excerpt: '林渡归来。', category: '剧情正文', keep: ['故事身份'] },
    ], source_identities: [
      { id: 'visitor', name: '林渡', source: 'manual', start: 0, end: 2, excerpt: '林渡', mentioned_only: true },
    ] })
  const role = await send('/entities/character', { id: crypto.randomUUID(), project_id: old, name: '林渡' })
  const before = await send('/chapters/' + chapter.id)
  const production = await send('/entities/character/' + role.id)
  await page.goto(origin + '/projects/' + old + '?tab=story')
  await page.getByText('尚无故事身份').waitFor()
  assert.deepEqual((await send('/projects/' + old + '/story-identities')).items, [])
  assert.deepEqual(await send('/chapters/' + chapter.id), before)
  assert.deepEqual(await send('/entities/character/' + role.id), production)
  console.log('Story identity browser checks passed')
} finally {
  await cleanup()
}
