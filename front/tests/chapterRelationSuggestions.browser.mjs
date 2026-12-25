import assert from 'node:assert/strict'

export async function checkRelations({ device, origin, studio, read, chapter }) {
  const path = studio + '/chapters/' + chapter.id
  const project = '/projects/' + chapter.project_id
  const edges = studio + project + '/story-relations/'
  const preview = changes => read(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
  const { evidence } = await preview({ selections: [] })
  const project_matches = {}
  const suggestions = async () => (await read(path + '/project-differences')).filter(row => row.field === 'relation')
  for (const display_name of ['工程师', '眼镜', '林渡', '阿旧']) {
    const { id } = await read(studio + project + '/story-identities', {
      request_id: crypto.randomUUID(), expected_revision: 0,
      attributes: { display_name, kind: display_name === '眼镜' ? 'object' : 'person' },
    })
    const current = { [evidence.find(row => row.kind === 'identity' && row.name === display_name).key]: id }
    Object.assign(project_matches, current)
    const { confirmation } = await preview({ project_matches: current })
    await read(path, { role_changes: { edits: {}, project_matches: current, confirmation } }, 'PATCH')
    if (display_name === '工程师') assert.deepEqual(await suggestions(), [])
  }
  const [owner, item] = Object.values(project_matches)
  const rows = await suggestions()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].value, '工程师 · 拥有 · 眼镜')
  assert.deepEqual((await read(edges + owner)).items, [])
  const page = await device()
  page.setDefaultTimeout(8000)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await page.goto(origin + project + '?tab=chapters')
  await click(/车间 · 编辑章节/)
  await click('故事理解')
  await click(/查看差异/)
  await page.getByRole('button', { name: '采用关系' }).waitFor()
  await page.goto(origin + project + '?tab=story')
  await click('章节建议')
  await click('采用关系')
  const confirm = page.getByRole('dialog', { name: '采用关系' })
  await confirm.getByRole('textbox').fill('已核实物主，交接不改变所有权')
  await confirm.getByRole('button', { name: '确认决定' }).click()
  await confirm.waitFor({ state: 'hidden' })
  const direct = (await read(edges + owner)).items
  assert.equal(direct.length, 1)
  assert.deepEqual((await read(edges + item)).items, direct)
  const [edge] = direct
  assert.deepEqual([edge.source_id, edge.semantic, edge.target_id], [owner, 'owns', item])
  const evidenceUrl = studio + project + '/story-evidence/relation/' + edge.id
  await read(path, { title: '核对物主' }, 'PATCH')
  const report = await read(evidenceUrl)
  assert.ok(report.citations[edge.request_id].sentence.includes(rows[0].excerpt))
  assert.equal((await suggestions())[0].decision, '采用关系')
  const fact = report.items.find(row => row.field === 'semantic')
  await read(evidenceUrl + '/review', {
    request_id: crypto.randomUUID(), fact_id: fact.id, expected_count: 0, scope: fact.scope,
    action: 'conflict', reason: '后章有相反凭据',
  })
  const disputed = await read(evidenceUrl)
  assert.equal(disputed.items.find(row => row.id === fact.id).reviews[0].reason, '后章有相反凭据')
  assert.ok(disputed.citations[edge.request_id].sentence.includes(rows[0].excerpt))
  assert.deepEqual((await read(edges + item)).items, [])
  if (process.argv.includes('--correct')) {
    const { id } = await read(studio + project + '/story-identities', {
      request_id: crypto.randomUUID(), expected_revision: 0,
      attributes: { display_name: '备用眼镜', kind: 'object' },
    })
    const key = evidence.find(row => row.kind === 'identity' && row.name === '眼镜').key
    const changes = { edits: {}, correct_from: item, project_matches: { [key]: id } }
    const plan = await preview(changes)
    assert.equal(plan.evidence[0].correction.sources[0].excerpt, rows[0].excerpt)
    assert.equal(plan.evidence[0].correction.sources[0].kind, '关系')
    await read(path, { role_changes: { ...changes, confirmation: plan.confirmation } }, 'PATCH')
    assert.equal((await read(evidenceUrl)).items.find(row => row.id === fact.id).pending, true)
    assert.deepEqual((await read(edges + id)).items, [])
    const [candidate] = await suggestions()
    assert.equal(candidate.peer_id, id)
    assert.equal(candidate.decision, '')
  }
}
