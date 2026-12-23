import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4910, 8910]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-periods-', port: 4910, apiPort: 8910,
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
  const person = (display_name, identification, kind = 'person') => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind },
  })
  const worker = await person('江涛', '工程师')
  const team = await person('行动队', '救援', 'group')
  const institute = await person('研究院', '上级', 'group')
  const member = await person('小秦', '志愿者')
  const add = (source, target, semantic, extra = {}) => send(path, {
    source_id: source.id, target_id: target.id, semantic, scope: '全剧', evidence: '组织档案',
    confirmed_setting: true, expected_revision: 0, request_id: crypto.randomUUID(), ...extra,
  })
  await add(team, institute, 'subordinate')
  await add(member, team, 'member')
  await add(worker, team, 'employed', { position: '顾问', condition: '梦境' })
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  const button = name => page.getByRole('button', { name })
  const field = name => page.getByLabel(name, { exact: true })
  await button(/行动队.*救援/).click()
  const save = async () => {
    await field('确认独立组织设定').check()
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST'),
      button('保存关系').click(),
    ])
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    await page.getByText('人工设定 · 已确认 · 依据有效 · ' + receipt.id + ' · ' + receipt.request_id, { exact: true }).waitFor()
    return receipt
  }
  const appoint = async (position, start, end) => {
    await button('新建组织关系').click({ timeout: 8000 })
    await field('另一端身份').selectOption(worker.id)
    await button('交换端点').click()
    await field('组织关系').selectOption('employed')
    await field('职务').fill(position)
    await field('剧情开始年').fill(start)
    await field('剧情结束年').fill(end)
    await field('适用范围').fill('主线')
    await field('独立设定依据').fill(position + '聘书')
    const receipt = await save()
    assert.equal(receipt.source_id, worker.id)
    assert.equal(receipt.target_id, team.id)
    assert.equal(receipt.position, position)
    return receipt
  }
  const first = await appoint('外聘工程师', '1', '2')
  const second = await appoint('主任', '4', '6')
  await field('关系类型').selectOption('organization')
  await button('查询关系').click()
  await button(/小秦.*成员/).waitFor()
  await button(/研究院.*上级组织/).waitFor()
  const query = async year => {
    await field('具体含义').selectOption('employed')
    await field('查询起年').fill(year)
    await field('查询止年').fill(year)
    await button('查询关系').click()
  }
  await query('3')
  await button(/主任.*不重叠/).waitFor()
  await button(/外聘工程师.*不重叠/).waitFor()
  await button(/梦境.*时间依据不足/).waitFor()
  assert.equal(await button(/小秦.*成员/).count(), 0)
  const basis = page.getByText(/^读取依据 · /)
  const current = await basis.getAttribute('title')
  assert.match(current, /^[a-f0-9]{64}$/)
  await query('5')
  await button(/主任.*明确匹配/).click()
  assert.equal(await basis.getAttribute('title'), current)
  await field('剧情结束年').fill('4')
  const edit = await save()
  assert.equal(edit.id, second.id)
  await button(/主任.*不重叠/).waitFor()
  assert.notEqual(await basis.getAttribute('title'), current)
  await page.reload()
  await button(/行动队.*救援/).click()
  await button(/主任.*不重叠/).click()
  assert.equal(await field('关系类型').inputValue(), 'organization')
  assert.equal(await field('具体含义').inputValue(), 'employed')
  assert.equal(await field('查询起年').inputValue(), '5')
  assert.equal(await field('剧情结束年').inputValue(), '4')
  assert.equal(await field('独立设定依据').inputValue(), '主任聘书')
  const rows = (await send(path + '/' + worker.id)).items
  for (const item of [first, edit]) assert.deepEqual(rows.find(row => row.id === item.id), item)
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(origin + '/projects/' + id + '?tab=story')
  await reopened.getByRole('button', { name: /江涛.*工程师/ }).click()
  await reopened.getByRole('button', { name: /行动队.*外聘工程师/ }).click()
  assert.equal(await reopened.getByLabel('独立设定依据').inputValue(), '外聘工程师聘书')
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story periods browser checks passed')
} finally {
  await cleanup()
}
