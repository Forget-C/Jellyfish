import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4904, 8904]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-attributes-', port: 4904, apiPort: 8904,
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
    await page.getByText(receipt.id, { exact: true }).waitFor()
    assert.deepEqual(await send(path + "/" + receipt.id), receipt)
    return receipt
  }
  page.setDefaultTimeout(5000)
  await button('新建身份').click()
  await field('显示名称').fill('渡')
  await button('添加称谓').click()
  await field('称谓原词').fill('老渡')
  await field('使用者').fill('船长')
  const pending = await save()
  await field('类型').selectOption('person')
  await field('检索专属属性').fill('职业')
  await field('职业 1').fill('渔夫')
  await button('添加职业').click()
  await field('职业 2').fill('木匠')
  await field('职业 2 状态').selectOption('denied')
  await field('检索专属属性').clear()
  await field('性格特征 1').fill('外向')
  await field('性格特征 1 状态').selectOption('disputed')
  await field('稳定能力 1').fill('潜水')
  await field('物种').fill('水族')
  const person = await save()
  assert.equal(person.id, pending.id)
  assert.equal(person.attributes.origin, undefined)
  assert.equal(person.facts.find(f => f.value === '外向').statement, 'disputed')
  await field('职业 1').fill('船工')
  const edited = await save()
  const denied = person.facts.find(f => f.value === '木匠')
  assert.equal(denied.statement, 'denied')
  assert.deepEqual(edited.facts.find(f => f.value === '木匠'), denied)
  const sibling = await send(path, { request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '澜', kind: 'creature' } })
  const relations = '/projects/' + id + '/story-relations'
  const relation = await send(relations, { request_id: crypto.randomUUID(), expected_revision: 0,
    source_id: person.id, target_id: sibling.id, semantic: 'older_sibling',
    scope: '全剧', evidence: '渡是澜的哥哥', confirmed_setting: true })
  await field('类型').selectOption('creature')
  await page.getByText(/保留.*水族.*潜水|保留.*潜水.*水族/).waitFor()
  await button('取消改类').click()
  assert.deepEqual(await send(path + '/' + person.id), edited)
  await field('类型').selectOption('creature')
  await field('处理 船工').selectOption('identification')
  await field('处理 木匠').selectOption('remove')
  await field('处理 外向').selectOption('physiological_traits')
  await button('应用改类').click()
  const changed = await save()
  assert.equal(changed.id, person.id)
  assert.deepEqual(changed.facts.find(f => f.field === 'aliases'), pending.facts.find(f => f.field === 'aliases'))
  assert.equal(changed.attributes.occupations, undefined)
  assert.equal(changed.attributes.species, '水族')
  assert.equal(changed.attributes.display_name, '渡')
  assert.deepEqual(changed.attributes.physiological_traits, ['外向'])
  assert.match(changed.attributes.identification, /船工/)
  assert.deepEqual(changed.facts.find(f => f.value === '外向').sources, [person.request_id])
  assert.equal(changed.facts.find(f => f.value === '外向').statement, 'disputed')
  const examples = [
    ['group', '船社', { 群体性质: '互助组织', '职能 1': '救灾', '集体特征 1': '团结' }],
    ['place', '码头', { 场所类别: '港口', '固定环境特征 1': '水浅', '用途 1': '停船' }],
    ['object', '船', { 型号: '甲', '材质 1': '木', '用途 1': '渡河', '独特标记 1': '蓝点' }],
    ['other', '潮', { 存在方式: '无形', '特有性质 1': '流动' }],
  ]
  for (const [kind, name, values] of examples) {
    await button('新建身份').click()
    await field('显示名称').fill(name)
    await field('类型').selectOption(kind)
    for (const [label, text] of Object.entries(values)) await field(label).fill(text)
    if (kind === 'other') {
      await button('保存设定').click()
      await page.getByRole('alert').filter({ hasText: /具体类别描述/ }).first().waitFor()
      assert.equal(await field('存在方式').inputValue(), '无形')
      await field('具体类别描述').fill('潮汐意志')
    }
    if (kind === 'object') {
      await button('添加材质').click()
      await field('材质 2').fill('青铜')
    }
    const receipt = await save()
    for (const value of Object.values(values)) assert.ok(receipt.facts.some(f => f.value === value))
    if (kind === 'object') {
      await field('材质 1').fill('竹')
      const fixed = await save()
      assert.deepEqual(fixed.facts.find(f => f.value === '青铜'), receipt.facts.find(f => f.value === '青铜'))
    }
  }
  await field("筛选属性").selectOption("materials")
  await field("属性值").fill("青铜")
  await button("查找").click()
  await page.getByRole("button", { name: /船.*物件/ }).waitFor()
  await page.getByRole("button", { name: /渡.*生物/ }).waitFor({ state: "hidden" })
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(page.url())
  await reopened.getByLabel('姓名或称谓', { exact: true }).fill('老渡')
  await reopened.getByRole('button', { name: '查找', exact: true }).click()
  await reopened.getByRole('button', { name: /渡.*生物/ }).click()
  await reopened.getByRole('button', { name: /澜.*年幼手足/ }).waitFor({ timeout: 5000 })
  for (const key of [person.id, sibling.id]) assert.deepEqual((await send(relations + '/' + key)).items, [relation])
  assert.equal(await reopened.getByLabel('物种', { exact: true }).inputValue(), '水族')
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Attribute checks passed')
} finally {
  await cleanup()
}
