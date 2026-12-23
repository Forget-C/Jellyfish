import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4923, 8923]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-relations-', port: 4923, apiPort: 8923,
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
  const person = (display_name, identification) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind: 'person' },
  })
  const jiang = await person('江涛', '剧作家')
  const lin = await person('林渡', '工程师')
  await person('林渡', '医生')
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  const button = name => page.getByRole('button', { name })
  const field = name => page.getByLabel(name, { exact: true })
  await page.getByLabel('姓名或称谓', { exact: true }).fill('江涛')
  await page.getByRole('button', { name: '查找', exact: true }).click()
  await page.getByRole('button', { name: /林渡.*工程师/ }).waitFor({ state: 'hidden' })
  await button(/江涛.*剧作家/).click()
  await button('新建亲属关系').click({timeout: 5000})
  await field('另一端身份').selectOption(lin.id)
  await field('亲属关系').selectOption('older_sibling')
  await field('原始称呼').fill('哥哥')
  await field('亲属细节').fill('收养')
  await field('适用范围').fill('全剧')
  await field('独立设定依据').fill('哥哥')
  await page.getByText('江涛是林渡的年长手足', { exact: true }).waitFor()
  await button('交换端点').click()
  await page.getByText('林渡是江涛的年长手足', { exact: true }).waitFor()
  await button('交换端点').click()
  await field('确认独立亲属设定').check()
  await button('保存关系').click()
  await page.getByRole('alert').first().waitFor()
  assert.equal(await field('亲属细节').inputValue(), '收养')
  await field('独立设定依据').fill('江涛是林渡的哥哥')
  await field('确认独立亲属设定').check()
  const [saved] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST'),
    button('保存关系').click(),
  ])
  const receipt = (await saved.json()).data
  assert.equal(receipt.source_id, jiang.id)
  assert.equal(receipt.target_id, lin.id)
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(page.url())
  await reopened.getByRole('button', { name: /林渡.*工程师/ }).click()
  await reopened.getByRole('button', { name: /江涛.*年长手足/ }).click()
  assert.equal(await reopened.getByLabel('原始称呼').inputValue(), '哥哥')
  assert.equal(await reopened.getByLabel('亲属细节').inputValue(), '收养')
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  for (const key of [jiang.id, lin.id]) assert.deepEqual((await send(path + '/' + key)).items, [receipt])
  await reopened.getByLabel('适用范围').fill('少年时期')
  await reopened.getByLabel('确认独立亲属设定').check()
  const [edited] = await Promise.all([
    reopened.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST'),
    reopened.getByRole('button', { name: '保存关系' }).click(),
  ])
  const update = (await edited.json()).data
  assert.equal(update.id, receipt.id)
  assert.equal(update.scope, '少年时期')
  for (const key of [jiang.id, lin.id]) assert.deepEqual((await send(path + '/' + key)).items, [update])
  await field('关系方向').selectOption('reverse', { timeout: 5000 })
  await page.getByText('没有匹配的关系', { exact: true }).waitFor()
  await field('关系类型').selectOption('kinship')
  await field('具体含义').selectOption('older_sibling')
  await field('关系方向').selectOption('forward')
  await button(/林渡.*年幼手足.*少年时期/).waitFor()
  const create = scope => send(path, {
    source_id: jiang.id, target_id: lin.id, semantic: 'older_sibling', term: '哥哥', kinship_type: '收养',
    evidence: '江涛是林渡的哥哥', scope, confirmed_setting: true, expected_revision: 0, request_id: crypto.randomUUID(),
  })
  for (let i = 1; i <= 5; i++) await create('阶段' + i)
  await button('重新查阅').click()
  await button('更多关系').waitFor()
  await create('新阶段')
  await button('更多关系').click()
  await page.getByText('读取依据已变化，请重新查阅').waitFor()
  await button('重新查阅').click()
  await button('更多关系').click()
  await page.getByText('已查到 7 条关系，已全部显示').waitFor()
  console.log('Story relation browser checks passed')
} finally {
  await cleanup()
}
