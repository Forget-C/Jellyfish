import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4937, 8937]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-handover-', port: 4937, apiPort: 8937,
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const { id } = await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })
  const chapter = await send('/chapters', { id: crypto.randomUUID(), project_id: id, index: 1, title: '渡口',
    request_id: crypto.randomUUID(), raw_text: '林渡归来。', summary: '旧摘要', source_classifications: [
      { id: 'c1', start: 0, end: 5, excerpt: '林渡归来。', category: '剧情正文', keep: ['故事身份'] },
    ], source_identities: [
      { id: 'visitor', name: '林渡', source: 'manual', start: 0, end: 2, excerpt: '林渡', mentioned_only: true },
    ] })
  const role = await send('/entities/character', { id: crypto.randomUUID(), project_id: id, name: '林渡' })
  const before = await send('/chapters/' + chapter.id)
  const production = await send('/entities/character/' + role.id)
  const root = '/projects/' + id
  const people = root + '/story-identities'
  const path = root + '/story-relations'
  const undo = root + '/story-changes/undo'
  const evidence = root + '/story-evidence/'
  const enter = async view => {
    await view.goto(origin + root)
    await view.getByText('故事资料', { exact: true }).first().click()
  }
  await enter(page)
  await page.getByText('尚无故事身份').waitFor()
  assert.deepEqual((await send(people)).items, [])
  const identity = (display_name, identification, kind = 'person') => send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind },
  })
  const first = await identity('林渡', '领航员')
  const second = await identity('林渡', '观察员')
  const engineer = await identity('工程师', '制镜人')
  const team = await identity('救援队', '水上', 'group')
  const glasses = await identity('眼镜', '铜框', 'object')
  const link = (source, target, semantic, basis, extra = {}) => send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: source.id, target_id: target.id,
    semantic, reusable: true, scope: '全剧', evidence: basis, confirmed_setting: true, ...extra,
  })
  const direct = async who => (await send(path + '/' + who.id)).items
  const handoff = await page.request.post(studio + path, { data: {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: second.id, target_id: glasses.id,
    semantic: 'owns', scope: '单次', evidence: '接过眼镜', confirmed_setting: true, reusable: false,
  } })
  assert.equal(handoff.status(), 422)
  assert.deepEqual(await direct(glasses), [])
  const kept = await link(second, glasses, 'keeps', '工程师递交眼镜，委托观察员长期保管')
  assert.deepEqual(await direct(glasses), [kept])
  const proof = evidence + 'relation/' + kept.id
  const fact = (await send(proof)).items.find(item => item.field === 'semantic')
  const reason = '阿旧以为眼镜属于林渡'
  await send(proof + '/review', {
    request_id: crypto.randomUUID(), fact_id: fact.id, expected_count: 0, action: 'retelling', reason, scope: '全剧',
  })
  const owners = async () => (await send(path + '/query', { identity: glasses.id, semantic: 'owns', direction: 'reverse' })).items
  assert.deepEqual(await owners(), [])
  const owned = await link(engineer, glasses, 'owns', '工程师的发票')
  assert.deepEqual(await owners(), [owned])
  const shared = await link(team, glasses, 'owns', '队内共有协议')
  assert.deepEqual(new Set(await owners()), new Set([owned, shared]))
  const hire = (who, start_year, end_year, basis) => link(who, team, 'employed', basis, {
    position: '队员', start_year, end_year,
  })
  const early = await hire(first, 1, 2, '早期聘书')
  const later = await hire(first, 5, 8, '复聘通知')
  const other = await hire(second, 3, 6, '观察员名册')
  const identityProof = async who => (await send(evidence + 'identity/' + who.id)).items
  const originalProofs = await Promise.all([first, second].map(identityProof))
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const submit = async (url, name) => {
    const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith(url)), click(name)])
    assert.ok(response.ok(), await response.text())
    const data = (await response.json()).data
    if (name.startsWith('确认')) assert.deepEqual(await send(url, response.request().postDataJSON()), data)
    return data
  }
  await page.reload()
  await page.getByRole('button', { name: /林渡.*领航员/ }).click()
  page.setDefaultTimeout(10000)
  await click('合并身份')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('被合入身份').selectOption(second.id)
  const merge = people + '/merge'
  const plan = await submit(merge + '/preview', '预览合并')
  assert.deepEqual(plan.blockers, [])
  assert.equal(plan.keep.id, first.id)
  assert.equal(plan.absorb.id, second.id)
  assert.deepEqual(new Set(await direct(second)), new Set([kept, other]))
  await dialog.getByLabel('辨识说明').selectOption('keep')
  const receipt = await submit(merge, '确认合并')
  assert.deepEqual(await send(people + '/' + first.id), receipt.result)
  const redirected = await send(people + '/' + second.id)
  assert.deepEqual(receipt.absorbed, second)
  assert.equal(redirected.merged_into, first.id)
  assert.deepEqual(new Set((await direct(first)).map(edge => edge.id)), new Set([early.id, later.id, kept.id, other.id]))
  const edited = await send(people, {
    identity_id: engineer.id, request_id: crypto.randomUUID(), expected_revision: engineer.revision,
    attributes: { ...engineer.attributes, identification: '首席制镜人' },
  })
  await page.getByText(/已合并至/).first().waitFor()
  await click('撤销操作')
  const preview = await submit(undo + '/' + receipt.request_id, '预览撤销')
  const [item] = preview.items
  assert.equal(item.status, 'ready')
  assert.deepEqual(new Set(item.identities.map(row => row.id)), new Set([first.id, second.id]))
  assert.deepEqual(await send(people + '/' + second.id), redirected)
  const restored = await submit(undo, '确认撤销')
  assert.equal(restored.change_id, receipt.request_id)
  assert.deepEqual(restored.selected, [item.id])
  assert.deepEqual(await send(undo), [])

  for (const [who, edges] of [[first, [early, later]], [second, [other, kept]]]) {
    const current = await send(people + '/' + who.id)
    assert.deepEqual(current.attributes, who.attributes)
    assert.equal(current.merged_into, null)
    const rows = await direct(who)
    assert.equal(rows.length, edges.length)
    for (const edge of edges) {
      const row = rows.find(entry => entry.id === edge.id)
      if (who === first) assert.deepEqual(row, edge)
      else assert.deepEqual(row, {
        ...edge, revision: 3, request_id: row.request_id, evidence_start: 1, restored_from: 1, migrated: true,
      })
      const facts = await send(evidence + 'relation/' + edge.id)
      assert.equal(facts.items.find(entry => entry.field === 'semantic').groups[0].sources[0].request_id, edge.request_id)
    }
  }
  assert.deepEqual(await Promise.all([first, second].map(identityProof)), originalProofs)
  const record = evidence + 'identity/' + first.id
  const identityFact = (await send(record)).items.find(entry => entry.field === 'identity')
  await send(record + '/review', {
    request_id: crypto.randomUUID(), expected_count: 0, fact_id: identityFact.id, peer_id: second.id,
    action: 'distinct', reason: '两位林渡同时在队', scope: '全剧',
  })
  const pair = { keep: first.id, absorb: second.id }
  const blocked = await send(merge + '/preview', pair)
  assert.match(blocked.blockers.join(), /明确区分/)
  const snapshot = () => Promise.all([send(people), direct(first), direct(second), direct(glasses), send(record), send(proof)])
  const corrected = await snapshot()
  const denied = await page.request.post(studio + merge, { data: {
    ...pair, request_id: crypto.randomUUID(), basis: blocked.basis,
    choices: Object.fromEntries(blocked.conflicts.map(field => [field, 'keep'])),
  } })
  assert.equal(denied.status(), 409)
  assert.deepEqual(await snapshot(), corrected)
  const view = await device()
  await enter(view)
  await view.getByRole('button', { name: /眼镜.*铜框/ }).click()
  await view.getByRole('button', { name: '打开关系图谱' }).click()
  await view.locator('.story-graph canvas').first().waitFor()
  view.setDefaultTimeout(10000)
  for (const [name, edge] of [[/工程师.*所有者/, owned], [/救援队.*所有者/, shared], [/林渡.*保管者/, kept]]) {
    await view.getByRole('button', { name }).click()
    const detail = view.getByLabel('图谱详情')
    await detail.getByText(edge.id).waitFor()
    await detail.getByText(edge.evidence, { exact: false }).first().waitFor()
  }
  await view.getByText('关系事实依据').click()
  await view.getByText(reason, { exact: true }).first().waitFor()
  await enter(view)
  await view.getByRole('button', { name: /林渡.*领航员/ }).click()
  await view.getByLabel('关系类型', { exact: true }).selectOption('organization')
  await view.getByRole('button', { name: '打开关系图谱' }).click()
  await view.locator('.story-graph canvas').first().waitFor()
  view.setDefaultTimeout(7000)
  await view.getByText('共同联系', { exact: true }).press('Enter')
  await view.getByLabel('另一身份').selectOption(second.id)
  const find = view.getByRole('button', { name: '查找共同联系' })
  await find.click()
  const result = view.getByLabel('共同联系结果')
  await result.getByText('曾有关联', { exact: true }).first().waitFor()
  assert.equal(await result.getByText('曾有关联', { exact: true }).count(), 2)
  await view.getByLabel('核对同一时期').check()
  await find.click()
  for (const text of ['共同有效 5 – 6', '不重叠']) await result.getByText(text, { exact: true }).waitFor()
  const overlap = result.locator('article').filter({ hasText: '共同有效' })
  for (const [index, edge] of [later, other].entries()) {
    const step = overlap.locator('details').nth(index)
    await step.locator('summary').click()
    await step.getByText(edge.id, { exact: true }).waitFor()
    await step.getByText(edge.evidence, { exact: true }).waitFor()
    await step.getByText(/全剧.*队员/).waitFor()
    if (index === 0) {
      const locate = step.getByRole('button', { name: '在图谱查看关系' })
      await locate.click()
      const preview = view.getByLabel('图谱详情')
      await preview.getByText(edge.id).waitFor()
      await preview.press('Escape')
      assert.ok(await locate.evaluate(node => node === document.activeElement))
    } else await step.getByText('关系超出当前图谱显示范围').waitFor()
  }
  await view.getByText('最短路径', { exact: true }).click()
  await view.getByLabel('路径终点').selectOption(second.id)
  await view.getByLabel('整条路径同时成立').check()
  await view.getByRole('button', { name: '查找路径' }).click()
  await view.getByText('已显示全部最短路径').waitFor()
  assert.deepEqual(new Set(await owners()), new Set([owned, shared]))
  for (const [direction, edge] of [['正向经过', later], ['反向经过', other]]) {
    const step = view.locator('details').filter({ has: view.locator('summary', { hasText: direction }) }).last()
    await step.locator('summary').click()
    await step.getByText(edge.id, { exact: true }).waitFor()
  }
  assert.deepEqual(await snapshot(), corrected)
  assert.deepEqual(await send(people + '/' + engineer.id), edited)
  assert.deepEqual(await send('/chapters/' + chapter.id), before)
  assert.deepEqual(await send('/entities/character/' + role.id), production)
  console.log('Story handover journey passed')
} finally {
  await cleanup()
}
