import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4919, 8919]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-queue-', port: 4919, apiPort: 8919,
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const other = await project()
  const id = await project()
  const path = '/projects/' + id + '/story-relations'
  const person = (display_name, identification, summary) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, summary, kind: 'person' },
  })
  const jiang = await person('江涛', '剧作家')
  const lin = await person('林渡', '工程师', '哥哥的本名为江涛')
  const evidence = '/projects/' + id + '/story-evidence'
  const facts = await send(evidence + '/identity/' + jiang.id)
  const name = facts.items.find(item => item.field === 'display_name')
  assert.equal(name.groups[0].sources[0].request_id, jiang.request_id)
  const twin = await person("江涛", "画家")
  const relation = await send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: jiang.id, target_id: lin.id,
    semantic: 'older_sibling', scope: '少年时期', kinship_type: '收养', term: '哥哥',
    evidence: '林渡由江家收养，江涛为长兄', confirmed_setting: true,
  })
  const subject = evidence + '/relation/' + relation.id
  const fact = (await send(subject)).items.find(item => item.field === 'term')
  const review = (action, expected_count, reason) => send(subject + '/review', {
    request_id: crypto.randomUUID(), fact_id: fact.id, action, expected_count, reason, scope: fact.scope,
  })
  await review('conflict', 0, '同一场次否认亲属关系')
  await send(evidence + '/identity/' + jiang.id + '/source', {
    request_id: crypto.randomUUID(), expected_count: 0, withdrawn: true, fact_id: name.id, source: name.groups[0].sources[0],
  })
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  await page.getByLabel('姓名或称谓').fill('林渡')
  await page.getByRole('button', { name: '查找', exact: true }).click()
  await page.getByRole('button', { name: /江涛.*剧作家/ }).first().waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '待核对 · 3' }).click({ timeout: 5000 })
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /疑似重复/ }).waitFor()
  await dialog.getByRole('button', { name: /依据待复核/ }).waitFor()
  await dialog.getByRole('button', { name: /事实争议/ }).click()
  await dialog.getByText('同一场次否认亲属关系', { exact: true }).waitFor()
  assert.equal(await dialog.getByLabel('核对事实').inputValue(), fact.id)
  await dialog.getByText('核对反证与人工决定').click()
  async function decide(action, reason) {
    await dialog.getByLabel('处理方式').selectOption(action)
    await dialog.getByLabel('说法或决定依据').fill(reason)
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/review')),
      dialog.getByRole('button', { name: '保存核对决定' }).click(),
    ])
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    assert.equal(receipt.fact_id, fact.id)
    await dialog.getByText(receipt.request_id, { exact: false }).first().waitFor()
    await dialog.getByText(reason, { exact: true }).waitFor()
  }
  await dialog.getByLabel('处理方式').selectOption('conflict')
  await dialog.getByLabel('判断适用条件').fill('错误范围')
  await dialog.getByLabel('说法或决定依据').fill('不应生效')
  const [failed] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/review')),
    dialog.getByRole('button', { name: '保存核对决定' }).click(),
  ])
  assert.equal(failed.status(), 422)
  await dialog.getByRole('button', { name: '取消核对' }).click()
  assert.equal((await send(evidence + '/queue')).length, 3)
  await decide('defer', '等候核实')
  await dialog.getByText('待核对 · 3', { exact: true }).waitFor()
  await decide('exclude', '明确排除这一称呼')
  await dialog.getByText('待核对 · 2', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('姓名或称谓').inputValue(), '林渡')
  const reopened = await device()
  await reopened.goto(page.url())
  await reopened.getByRole('button', { name: '待核对 · 2' }).click()
  await reopened.getByRole('button', { name: /依据待复核/ }).waitFor()
  assert.equal((await send(evidence + '/queue')).length, 2)
  assert.deepEqual(await send('/projects/' + other + '/story-evidence/queue'), [])
  const [pair] = (await send(evidence + '/queue')).filter(item => item.peer)
  assert.deepEqual(new Set([pair.identity.id, pair.peer.id]), new Set([jiang.id, twin.id]))
  const personPath = path.replace('relations', 'identities')
  const stage = await send(personPath, {
    attributes: { display_name: '陈舟', kind: 'person' }, expected_revision: 0, request_id: crypto.randomUUID(),
    role: { name: '小陈', stage: '青年', evidence: '手稿', confirmation: 'confirmed', traits: ['戴眼镜'] },
  })
  const change = { owner: stage.id, role: stage.roles[0].id, action: 'split' }
  const plan = await send(personPath + '/role-change/preview', change)
  await send(personPath + '/role-change', {
    ...change, request_id: crypto.randomUUID(), basis: plan.basis, choices: { 'trait-0': 'pending' },
    name: '老陈', stage: '老年', evidence: '后记',
  })
  const toSplit = await person('赵先生', '南方来客')
  const split = path.replace('relations', 'splits')
  const target = { identity_id: toSplit.id }
  const preview = await send(split + '/preview', target)
  await send(split, { ...target, basis: preview.basis, request_id: crypto.randomUUID(), names: ['赵甲', '赵乙'],
    retain: 0, assignments: { [toSplit.facts.find(f => f.field === 'identification').id]: null },
  })
  const identity = facts.items.find(f => f.field === 'identity')
  await send(evidence + '/identity/' + jiang.id + '/review', {
    request_id: crypto.randomUUID(), fact_id: identity.id, expected_count: 0, action: 'doubt',
    reason: '是否确有其人', scope: identity.scope,
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole('button', { name: '待核对 · 6' }).click()
  for (const [label, source] of [[/待确认身份/, '是否确有其人'], [/拆分归属待核对/, '南方来客'],
    [/阶段待核对/, '后记'], [/^归属待核对/, '戴眼镜']]) {
    await dialog.getByRole('button', { name: label }).click()
    await dialog.locator('.story-preview').getByText(source, { exact: false }).first().waitFor()
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
    await dialog.getByRole('button', { name: '返回待核对列表' }).click()
  }
  await dialog.getByRole('button', { name: /疑似重复/ }).click()
  await dialog.getByText('核对反证与人工决定').click()
  await dialog.getByLabel('处理方式').selectOption('distinct')
  await dialog.getByLabel('排除为同一身份').selectOption(pair.peer.id)
  await dialog.getByLabel('说法或决定依据').fill('画家与剧作家籍贯不同')
  await dialog.getByRole('button', { name: '保存核对决定' }).click()
  await dialog.getByText('待核对 · 5', { exact: true }).waitFor()
  const remaining = await send(evidence + '/queue')
  assert.ok(!remaining.some(item => item.id === pair.id))
  assert.ok(remaining.some(item => item.id === name.id && item.reasons.includes('unsupported')))
  assert.ok(remaining.some(item => item.id === identity.id && item.reasons.includes('identity')))
  console.log('Project review queue passed')
} finally { await cleanup() }
