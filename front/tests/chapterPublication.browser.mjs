import assert from 'node:assert/strict'

// 接续完整章的身份、角色与关系回执，在同一项目内反复核对同一位工程师。
export async function checkPublication({ device, origin, studio, read, chapter }) {
  const page = await device()
  page.setDefaultTimeout(8000)
  const project = '/projects/' + chapter.project_id
  const people = studio + project + '/story-identities'
  const engineer = (await read(people)).items.find(row => row.attributes.display_name === '工程师')
  const graph = studio + project + '/story-relations/' + engineer.id
  const [edge] = (await read(graph)).items
  assert.equal(edge.semantic, 'owns')
  const chapters = studio + '/chapters'
  const original = await read(chapters + '/' + chapter.id)
  const evidence = studio + project + '/story-evidence/identity/' + engineer.id
  const query = '?project_id=' + chapter.project_id
  const inbox = () => read(chapters + '/project-suggestions' + query)
  const rows = []
  for (const [i, title] of ['早班', '晚班', '交班', '转述'].entries()) {
    const shift = i === 3 ? '早班' : title
    const raw_text = '工程师遇到路人。' + shift + '工友叫他师傅。' + shift + '经理叫他老周。'
    const source_identities = ['工程师', '路人'].map((excerpt, index) => ({
      name: excerpt, id: 'local-' + index, source: 'manual', mentioned_only: false,
      start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt,
    }))
    source_identities[0].aliases = ['师傅', '老周'].map(excerpt => ({
      excerpt, start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + 2, conditions: '今年',
    }))
    const id = crypto.randomUUID()
    await read(chapters, { id, project_id: chapter.project_id, index: i + 2, title, raw_text, source_identities })
    const path = chapters + '/' + id
    const preview = role_changes => read(path + '/identity-preview', { role_changes })
    const [local] = (await preview({ edits: {}, selections: [] })).evidence
    const match = async (target, correct_from) => {
      const changes = { edits: {}, project_matches: { [local.key]: target }, correct_from }
      const { confirmation } = await preview(changes)
      const update = { role_changes: { ...changes, confirmation } }
      if (correct_from) {
        const impact = await read(path + '/source-preview', update)
        if (impact.items.length) update.source_choice = { token: impact.token, settings: [] }
      }
      await read(path, update, 'PATCH')
    }
    await match(engineer.id)
    const item = async value => (await inbox()).find(row => row.chapter_id === id && row.value === value)
    const decide = (token, action, extras = {}) => read(path + '/suggestion-decisions' + query, {
      token, action, reason: '核对' + title, ...extras,
    })
    rows.push({ id, title, path, raw_text, item, decide, match })
  }
  const [first, second, extra, copy] = rows
  const before = await read(evidence)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const oldVersion = (await read(first.path)).basis_version
  await copy.decide((await copy.item('师傅')).token, '暂缓')
  await page.goto(origin + project + '?tab=chapters')
  await click(/早班 · 编辑章节/)
  await page.getByLabel('章节名称', { exact: true }).fill('早班补记')
  await click('故事理解')
  await click('仅确认本章')
  await page.getByText('章节已保存').waitFor()
  assert.equal((await read(first.path)).title, '早班补记')
  assert.equal((await copy.item('师傅')).decision, '暂缓')
  assert.deepEqual(await read(evidence), before)

  const saved = await read(first.path + '/history')
  const stale = await copy.item('师傅')
  await copy.decide(stale.token, '拒绝本次')
  await assert.rejects(copy.decide(stale.token, '采用称谓'), /409/)
  await assert.rejects(first.decide((await first.item('师傅')).token, '采用称谓', {
    expected_basis_version: oldVersion,
  }), /409/)
  for (const [value, grouping] of [['师傅', '各章独立支持'], ['老周', '各章须合读']]) {
    const include = async other => first.decide((await first.item(value)).token, '采用称谓', {
      grouping, additional: [{ chapter_id: other.id, token: (await other.item(value)).token }],
    })
    await assert.rejects(include(copy), /409/)
    await include(second)
  }
  assert.deepEqual(await read(first.path + '/history'), saved)
  const fact = async value => (await read(evidence)).items.find(row => row.value === value)
  assert.deepEqual((await fact('师傅')).groups.map(g => g.sources.length), [1, 1])
  assert.deepEqual((await fact('老周')).groups.map(g => g.sources.length), [2])
  await extra.decide((await extra.item('师傅')).token, '追加出处')
  await extra.decide((await extra.item('老周')).token, '仅保留本章')
  await assert.rejects(extra.decide((await extra.item('老周')).token, '追加出处'), /409/)
  await copy.decide((await copy.item('老周')).token, '明确排除')
  await assert.rejects(copy.decide((await copy.item('老周')).token, '追加出处'), /409/)
  assert.equal((await fact('师傅')).groups.length, 3)
  assert.equal((await fact('老周')).groups.length, 1)
  assert.deepEqual(await read(chapters + '/' + chapter.id), original)
  const supports = await read(evidence)
  const cites = (await fact('师傅')).groups.map(group => supports.citations[group.sources[0].request_id].sentence)
  assert.deepEqual(cites.sort(), ['早班工友叫他师傅。', '晚班工友叫他师傅。', '交班工友叫他师傅。'].sort())
  await page.goto(origin + project + '?tab=story')
  await click('章节建议')
  const done = page.getByText(/已处理 ·/)
  await done.waitFor()
  if (!await done.evaluate(summary => summary.parentElement.open)) await done.click()
  await page.getByText(/已正式更新 · 核对交班/).first().waitFor()

  // 位置移动与删章转设定只能影响相应依据，原先的合读事实不能退化成单章支持。
  const shifted = '雨停了。' + first.raw_text
  await read(first.path, { raw_text: shifted }, 'PATCH')
  const current = await read(evidence)
  const moved = Object.values(current.citations).find(row => row.sentence === '早班工友叫他师傅。')
  assert.equal(moved.start, shifted.indexOf('师傅'))
  const plan = await read(first.path + '/deletion-preview')
  const keep = plan.items.find(row => row.value === '老周')
  assert.equal(keep.effect, '失去最后支持')
  assert.equal(plan.items.find(row => row.value === '师傅').effect, '仍有独立支持')
  await read(first.path + '/deletion', { token: plan.token, settings: [keep.id] })
  assert.equal((await page.request.get(first.path)).status(), 404)
  assert.ok((await fact('老周')).groups.some(group => group.sources[0].kind === 'setting'))
  assert.equal((await fact('师傅')).pending, false)

  // 同一项目内改派并撤销，不回滚之后的独立标题。
  const other = await read(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '工程师', kind: 'person', identification: '另一车间' },
  })
  const [prior] = await read(second.path + '/history')
  await second.match(other.id, engineer.id)
  const history = studio + project + '/story-changes/undo'
  const [entry] = await read(history)
  assert.match(entry.title, /关联调整/)
  await read(second.path, { title: '补录的晚班' }, 'PATCH')
  const revert = await read(history + '/' + entry.change_id)
  await read(history, { change_id: entry.change_id, request_id: crypto.randomUUID(),
    selected: [entry.change_id], basis: revert.basis })
  const corrected = await read(second.path)
  assert.equal(corrected.title, '补录的晚班')
  assert.equal(corrected.understanding.project_matches[0].project_identity_id, engineer.id)
  await page.goto(origin + project + '?tab=chapters')
  await click(/补录的晚班 · 编辑章节/)
  await click('版本历史')
  await click(new RegExp('比较记录 #' + prior.id + ' ·'))
  await click('整条恢复到草稿')
  await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  assert.deepEqual(await read(second.path), corrected)
  await click('保存')
  await page.getByText('章节已保存').waitFor()
  assert.equal((await read(second.path + '/history'))[0].restored_from, prior.id)
  for (const row of [second, extra]) {
    const deletion = await read(row.path + '/deletion-preview')
    await read(row.path + '/deletion', { token: deletion.token, settings: [] })
  }
  assert.equal((await fact('师傅')).pending, true)
  assert.equal((await fact('老周')).pending, false)
  assert.deepEqual((await read(graph)).items, [edge])
  assert.deepEqual(await read(chapters + '/' + chapter.id), original)

  // 在转述章显式采用阶段，随后改项目角色。章内原文、判断和画布都不得跟随改写。
  const preview = role_changes => read(copy.path + '/identity-preview', { role_changes })
  const confirm = async changes => {
    const { confirmation } = await preview(changes)
    await read(copy.path, { role_changes: { ...changes, confirmation } }, 'PATCH')
  }
  await confirm({ edits: { 'local-0': [{ id: 'outside', name: '外场', scope: '车间', reason: '外场工程师',
    start: 0, end: 3, excerpt: '工程师' }] } })
  const role = (await preview({ edits: {}, selections: [] })).evidence.find(row => row.kind === 'role')
  await confirm({ edits: {}, project_matches: { [role.key]: engineer.roles[0].id } })
  const canvas = await read(copy.path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const locked = await read(copy.path)
  const person = await read(people + '/' + engineer.id)
  await read(people, {
    identity_id: person.id, expected_revision: person.revision, request_id: crypto.randomUUID(),
    statements: person.statements,
    alias_conditions: person.facts.filter(row => row.field === 'aliases').map(row => row.condition ?? {}),
    attributes: person.attributes, role: { id: person.roles[0].id, name: '外场', stage: '外场', traits: ['短发'],
      plot_scope: '车间', evidence: '新修订的外场记录', confirmation: 'confirmed' },
  })
  const impacts = await read(chapters + '/project-impacts' + query)
  assert.ok(impacts.some(row => row.adopted && row.chapter_id === copy.id && row.current.includes('新修订的外场记录')))
  await page.goto(origin + project + '?tab=story')
  await click('旧章影响')
  await page.getByRole('dialog', { name: '旧章影响' }).getByText(/新修订的外场记录/).first().waitFor()
  assert.deepEqual(await read(copy.path), locked)
  assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + query)).document, canvas.document)
  assert.deepEqual(await read(chapters + '/' + chapter.id), original)
}
