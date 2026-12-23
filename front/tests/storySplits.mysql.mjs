import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4917, 8917]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-splits-', port: 4917, apiPort: 8917,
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
  const path = '/projects/' + id + '/story-relations'
  const people = path.replace('relations', 'identities')
  const person = (display_name, extra = {}) => send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, kind: 'person', ...extra },
  })
  const lin = await person('林先生', { aliases: ['林老板'], occupations: ['商人'], origin: '南方' })
  const peer = await person('江涛')
  const save = scope => send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: peer.id, target_id: lin.id,
    semantic: 'older_sibling', scope, kinship_type: '收养', term: '哥哥',
    evidence: '江涛为林老板的长兄', confirmed_setting: true,
  })
  const edge = await save('幼年')
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  await page.getByRole('button', { name: /林先生/ }).first().click()
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const dialog = page.getByRole('dialog')
  async function choose() {
    await click('拆分身份')
    await dialog.getByLabel('身份名称 1').fill('林甲')
    await dialog.getByLabel('身份名称 2').fill('林乙')
    await dialog.getByLabel('沿用原编号').selectOption('1')
    await dialog.getByLabel(/归属.*林老板/).first().selectOption('0')
    await dialog.getByLabel(/归属.*商人/).selectOption('1')
    await dialog.getByLabel(/归属.*南方/).selectOption('pending')
    await dialog.getByLabel(/归属.*幼年/).selectOption('0')
    await click('预览拆分')
    await dialog.getByText(edge.request_id, { exact: false }).first().waitFor()
  }
  await choose()
  await click('取消变更')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await send(people + '/' + lin.id), lin)
  await choose()
  await save('成年')
  await click('确认提交')
  await dialog.getByText(/已变化/).waitFor()
  assert.equal((await send(people)).items.length, 2)
  await dialog.getByLabel(/归属.*成年/).selectOption('1')
  await click('预览拆分')
  await click('确认提交')
  await dialog.waitFor({ state: 'hidden' })
  await page.getByText('拆分记录', { exact: true }).first().waitFor()
  const kept = await send(people + '/' + lin.id)
  assert.equal(kept.attributes.display_name, '林乙')
  assert.deepEqual(kept.attributes.occupations, ['商人'])
  const added = (await send(people)).items.find(item => item.attributes.display_name === '林甲')
  assert.deepEqual(added.attributes.aliases, ['林老板'])
  assert.equal(added.attributes.origin, undefined)
  assert.deepEqual((await send(path + '/' + added.id)).items.map(row => row.scope), ['幼年'])
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(origin + '/projects/' + id + '?tab=story')
  await reopened.getByRole('button', { name: /林甲/ }).first().click()
  for (const item of [kept, added]) {
    await reopened.getByText('追查合并去向', { exact: true }).click()
    await reopened.getByLabel('原身份编号').fill(item.id)
    await reopened.getByRole('button', { name: '追查编号' }).click()
    await reopened.getByRole('button', { name: '查看当前主体' }).click()
    await reopened.getByLabel('显示名称', { exact: true }).waitFor()
    assert.equal(await reopened.getByLabel('显示名称', { exact: true }).inputValue(), item.attributes.display_name)
  }
  await reopened.getByText('拆分记录', { exact: true }).first().click()
  await reopened.getByText(/南方.*待核对/).first().waitFor()
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story split browser checks passed')
} finally {
  await cleanup()
}
