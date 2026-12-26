import assert from 'node:assert/strict'

export async function checkEmployment({ page, origin, send, studio, chapter, raw, end, first, renewal }) {
  page.setDefaultTimeout(10000)
  const project = '/projects/periods'
  const base = studio + project
  const preview = changes => send(chapter + '/identity-preview', { role_changes: { edits: {}, ...changes } })
  const { evidence } = await preview({ selections: [] })
  const person = async (display_name, kind = 'person') => (await send(base + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, kind },
  })).id
  const worker = await person('林渡')
  const factory = await person('甲厂', 'group')
  const project_matches = Object.fromEntries(evidence.filter(row => row.kind === 'identity')
    .map(row => [row.key, row.name === '甲厂' ? factory : worker]))
  const { confirmation } = await preview({ project_matches })
  await send(chapter, { role_changes: { edits: {}, project_matches, confirmation } }, 'PATCH')
  for (const [excerpt, bounded] of [[renewal, true], [first, true], [first, false]]) {
    const rows = await send(chapter + '/project-differences')
    const proposal = rows.find(row => row.field === 'relation' && row.excerpt === excerpt && !!row.conditions.end_year === bounded)
    assert.ok(proposal, JSON.stringify(rows))
    await send(chapter + '/suggestion-decisions?project_id=periods', {
      token: proposal.token, action: '采用关系', reason: '逐次核对任职记录',
    })
  }
  const path = base + '/story-relations'
  const direct = async () => (await send(path + '/' + worker)).items
  const before = await direct()
  assert.equal(before.length, 3)
  const former = before.find(edge => !edge.end_year)
  const term = before.find(edge => edge.condition.includes('1月4日'))
  if (process.argv.includes('--delete')) {
    const url = base + '/story-evidence/relation/' + term.id
    const facts = (await send(url)).items
    const main = facts.find(row => row.field === 'semantic')
    const until = facts.find(row => row.field === 'end_year')
    const support = await send(base + '/story-evidence/identity/' + worker)
    await send(url, { request_id: crypto.randomUUID(), fact_id: main.id, stance: 'support',
      sources: [support.items.find(row => row.field === 'identity').groups[0].sources[0]] })
    const plan = await send(chapter + '/deletion-preview')
    assert.equal(plan.items.find(row => row.id === main.id).effect, '仍有独立支持')
    assert.equal(plan.items.find(row => row.id === until.id).effect, '失去限定')
    await send(chapter + '/deletion', { token: plan.token, settings: [] })
    const after = await send(url)
    assert.equal(after.items.find(row => row.id === main.id).pending, false)
    assert.equal(after.items.find(row => row.id === until.id).pending, true)
    assert.deepEqual(await direct(), [])
    return
  }
  const change = { raw_text: raw.replace('\n' + end, '') }
  const loss = await send(chapter + '/source-preview', change)
  assert.ok(loss.items.some(item => item.field === 'end_year' && item.effect === '失去限定'))
  change.source_choice = { token: loss.token, settings: [] }
  if (process.argv.includes('--source-race')) {
    const { overlap } = await import('./chapterSourceRace.mjs')
    const url = base + '/story-evidence/relation/' + term.id
    const until = (await send(url)).items.find(row => row.field === 'end_year')
    const expected_basis_version = (await send(chapter)).basis_version
    await overlap(chapter, { ...change, expected_basis_version }, 'PATCH', () => send(url + '/source', {
      request_id: crypto.randomUUID(), expected_count: 0, withdrawn: true,
      fact_id: until.id, source: until.groups[0].sources[0],
    }), 409)
    assert.equal((await send(chapter)).raw_text, raw)
    const currentPlan = await send(chapter + '/source-preview', { raw_text: change.raw_text })
    assert.ok(!currentPlan.items.some(item => item.id === until.id))
    await send(chapter, { ...change, source_choice: { token: currentPlan.token, settings: [] } }, 'PATCH')
    const fresh = await fetch(url)
    assert.ok(fresh.ok)
    const row = (await fresh.json()).data.items.find(item => item.id === until.id)
    assert.equal(row.withdrawn.length, 1)
    assert.equal(row.pending, true)
    assert.equal((await send(chapter)).raw_text, change.raw_text)
  } else {
    await send(chapter, change, 'PATCH')
  }
  const after = await direct()
  assert.deepEqual(after.map(edge => edge.id), before.filter(edge => edge.id !== term.id).map(edge => edge.id))
  const read = id => send(base + '/story-evidence/relation/' + id)
  assert.equal((await read(term.id)).items.find(item => item.field === 'end_year').pending, true)
  const current = await send(path + '/query', { identity: worker, year_from: 2025, year_to: 2025 })
  assert.equal(current.time_status[former.id], 'unknown')
  const peer = await person('江涛')
  const other = await person('乙厂', 'group')
  const employ = target_id => send(path, {
    source_id: peer, target_id, semantic: 'employed', scope: '现实', evidence: '独立设定',
    position: '职员', confirmed_setting: true, expected_revision: 0, request_id: crypto.randomUUID(),
  })
  const dependent = await employ(factory)
  const unrelated = await employ(other)
  const recorded = await read(dependent.id)
  const url = base + '/story-evidence/identity/' + factory
  const identity = (await send(url)).items.find(item => item.field === 'identity')
  await send(url + '/source', {
    request_id: crypto.randomUUID(), expected_count: 0, withdrawn: true,
    fact_id: identity.id, source: identity.groups[0].sources[0],
  })
  assert.deepEqual(await direct(), [])
  assert.deepEqual((await send(path + '/' + peer)).items, [unrelated])
  assert.deepEqual(await read(dependent.id), recorded)
  assert.ok((await send(chapter + '/project-differences')).some(row => row.kind === '关联' && row.target === factory))
  await page.goto(origin + project + '?tab=story&identity=' + peer)
  await page.getByText('已查到 1 条关系，已全部显示').waitFor()
  await page.getByRole('button', { name: '打开关系图谱' }).click()
  await page.locator('.story-graph canvas').first().waitFor()
  await page.locator('button.story-source').filter({ hasText: unrelated.id }).waitFor()
  assert.equal(await page.locator('button.story-source').filter({ hasText: dependent.id }).count(), 0)
  await page.getByRole('button', { name: '查阅暂停关系' }).click()
  await page.locator('button.story-source').filter({ hasText: '甲厂' }).waitFor()
  await page.goto(origin + project + '?tab=story&identity=' + worker)
  await page.getByText(worker, { exact: true }).first().waitFor()
}
