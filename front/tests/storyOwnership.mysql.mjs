import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4909, 8909]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-ownership-', port: 4909, apiPort: 8909,
})
try {
  const page = await device()
  page.setDefaultTimeout(30000)
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-relations'
  const identity = async (display_name, kind) => (await send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification: '合成', kind },
  })).id
  const glasses = await identity('眼镜', 'object')
  const lin = await identity('林渡', 'person')
  const engineer = await identity('工程师', 'person')
  const group = await identity('研究所', 'group')
  const lab = await identity('实验室', 'place')
  const park = await identity('园区', 'place')
  const sword = await identity('神剑', 'object')
  const lens = await identity('镜片', 'object')
  const direct = key => send(path + '/' + key)
  const hall = await identity('展厅', 'place')
  const toolbox = await identity('箱子', 'object')
  const tool = await identity('工具', 'object')
  const catalog = (await direct(glasses)).roles
  assert.deepEqual((await direct(glasses)).items, [])
  for (const [semantic, source_id, target_id, evidence] of [
    ['part_of', tool, toolbox, '暂放箱中'], ['located', tool, lab, '摄影构图'],
    ['uses', lin, glasses, '一次使用'], ['wears', lin, glasses, '临时佩戴'], ['carries', lin, glasses, '携带'],
  ]) {
    const response = await page.request.post(studio + path, { data: {
      request_id: crypto.randomUUID(), expected_revision: 0, source_id, target_id, semantic,
      evidence, confirmed_setting: true, scope: '单次', reusable: false,
    } })
    assert.equal(response.status(), 422)
  }
  assert.deepEqual((await direct(tool)).items, [])
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  const button = name => page.getByRole('button', { name })
  const field = name => page.locator('.story-relations').getByLabel(name, { exact: true })
  const select = async (view, name) => {
    await view.getByLabel('姓名或称谓', { exact: true }).fill(name)
    await view.getByRole('button', { name: '查找', exact: true }).click()
    await view.getByRole('button', { name: new RegExp(name + '.*合成') }).click()
  }
  await select(page, '眼镜')
  const save = async (peer, semantic, evidence, extra = {}, reverse = true) => {
    await button('新建稳定联系').click({ timeout: 5000 })
    await field('另一端身份').selectOption(peer)
    await field('稳定联系').selectOption(semantic)
    if (reverse) await button('交换端点').click()
    for (const [label, value] of Object.entries(extra)) await field(label).fill(value)
    await page.getByRole('textbox', { name: '适用范围', exact: true }).fill('主线')
    await field('独立设定依据').fill(evidence)
    await field('确认长期或跨章适用的独立设定').check()
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST'),
      button('保存关系').click(),
    ])
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    assert.equal(receipt.semantic, semantic)
    assert.equal(receipt.scope, '主线')
    assert.equal(receipt.evidence, evidence)
    await page.getByText(receipt.request_id, { exact: false }).first().waitFor()
    assert.deepEqual((await direct(peer)).items.find(item => item.id === receipt.id), receipt)
    return receipt
  }
  const keeps = await save(lin, 'keeps', '委托林渡长期保管')
  assert.deepEqual((await direct(glasses)).items, [keeps])
  const evidence = '/projects/' + id + '/story-evidence/relation/' + keeps.id
  const fact = (await send(evidence)).items.find(item => item.field === 'semantic')
  const reason = '阿旧以为眼镜属于林渡'
  const review = await send(evidence + '/review', {
    request_id: crypto.randomUUID(), fact_id: fact.id, expected_count: 0, action: 'retelling', reason, scope: '主线',
  })
  assert.equal(review.blocked, false)
  for (const key of ['holds', 'uses', 'manages', 'controls']) await save(lin, key, '长期设定 ' + key)
  const owners = async () => (await send(path + '/query', { identity: glasses, semantic: 'owns', direction: 'reverse' })).items
  assert.deepEqual(await owners(), [])
  const first = await save(engineer, 'owns', '工程师购买凭证', { 已知份额: '三成' })
  assert.equal(first.share, '三成')
  const second = await save(group, 'owns', '研究所共有协议')
  assert.equal(second.share, null)
  assert.deepEqual(new Set(await owners()), new Set([first, second]))
  assert.equal((await save(lens, 'part_of', '固定镜片')).target_id, glasses)
  await select(page, '实验室')
  await save(group, 'owns', '研究所产权证')
  assert.equal((await save(park, 'located', '实验室位于园区内', {}, false)).target_id, park)
  assert.ok((await save(hall, 'adjacent', '实验室紧邻展厅')).symmetric)
  await select(page, '神剑')
  const special = await save(lin, 'special', '剑谱记载神剑收徒', {
    联系名称: '收徒', 起点作用: '师父', 终点作用: '徒弟', 叙事条件: '剑灵苏醒',
  }, false)
  assert.equal(special.source_id, sword)
  assert.equal(special.target_role, '徒弟')
  assert.ok((await save(lens, 'special_pair', '剑谱记载共鸣', {
    联系名称: '共鸣', 双方作用: '共鸣方', 叙事条件: '月圆',
  })).symmetric)
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(origin + '/projects/' + id + '?tab=story')
  await select(reopened, '神剑')
  await reopened.getByRole('button', { name: /林渡.*徒弟.*收徒/ }).click()
  assert.equal(await reopened.getByLabel('起点作用').inputValue(), '师父')
  assert.deepEqual((await direct(sword)).roles, catalog)
  assert.equal((await send('/projects/' + id + '/story-identities/' + sword)).attributes.kind, 'object')
  await reopened.getByRole('button', { name: '返回列表' }).click()
  await select(reopened, '眼镜')
  await reopened.getByLabel('具体含义', { exact: true }).selectOption('owns')
  await reopened.getByRole('button', { name: /工程师.*所有者.*三成/ }).click()
  assert.equal(await reopened.getByLabel('已知份额').inputValue(), '三成')
  await reopened.getByLabel('具体含义', { exact: true }).selectOption('keeps')
  await reopened.getByRole('button', { name: /林渡.*保管者/ }).click()
  await reopened.getByText('关系事实依据').click()
  await reopened.getByText(reason, { exact: true }).first().waitFor()
  assert.deepEqual(new Set(await owners()), new Set([first, second]))
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story ownership browser checks passed')
} finally {
  await cleanup()
}
