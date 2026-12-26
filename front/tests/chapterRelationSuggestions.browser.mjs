import assert from 'node:assert/strict'

export async function checkRelations({ device, origin, studio, read, chapter }) {
  const path = studio + '/chapters/' + chapter.id
  const project = '/projects/' + chapter.project_id
  const edges = studio + project + '/story-relations/'
  const preview = changes => read(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
  const { evidence } = await preview({ selections: [] })
  const project_matches = {}
  const counter = process.argv.includes('--counter')
  let contested, earlier
  const suggestions = async () => (await read(path + '/project-differences')).filter(row => row.field === 'relation')
  for (const display_name of ['工程师', '眼镜', '林渡', '阿旧']) {
    const { id } = await read(studio + project + '/story-identities', {
      request_id: crypto.randomUUID(), expected_revision: 0,
      attributes: { display_name, kind: display_name === '眼镜' ? 'object' : 'person' },
    })
    const current = { [evidence.find(row => row.kind === 'identity' && row.name === display_name).key]: id }
    Object.assign(project_matches, current)
    if (counter && display_name === '眼镜') {
      const person = await read(studio + project + '/story-identities', {
        request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '陈叔', kind: 'person' },
      })
      const own = (period = {}) => read(edges.slice(0, -1), {
        request_id: crypto.randomUUID(), source_id: person.id, target_id: id, semantic: 'owns',
        reusable: true, share: '独占', confirmed_setting: true, expected_revision: 0,
        evidence: '陈叔的独有财产清单', scope: '现实', ...period,
      })
      contested = await own()
      earlier = await own({ start_year: 1970, end_year: 1975 })
      const url = studio + project + '/story-evidence/relation/' + contested.id
      const fact = (await read(url)).items.find(row => row.field === 'semantic')
      const notes = [['doubt', '阿旧怀疑'], ['dialogue', '林渡的对白'], ['retelling', '已知谎言的转述']]
      for (const [expected_count, [action, reason]] of notes.entries()) {
        await read(url + '/review', {
          request_id: crypto.randomUUID(), fact_id: fact.id, expected_count, scope: fact.scope, action, reason,
        })
        assert.equal((await read(edges + id)).items.length, 2)
      }
      assert.deepEqual((await read(url)).items.find(row => row.id === fact.id).reviews.map(row => row.reason),
        notes.map(([, reason]) => reason))
    }
    const { confirmation } = await preview({ project_matches: current })
    await read(path, { role_changes: { edits: {}, project_matches: current, confirmation } }, 'PATCH')
    if (display_name === '工程师') assert.deepEqual(await suggestions(), [])
  }
  const [owner, item] = Object.values(project_matches)
  const rows = await suggestions()
  if (process.argv.includes('--collab-layouts')) {
    const { reviewLayouts } = await import('./chapterCollaborationLayouts.mjs')
    const other = counter && await read(studio + project + '/story-identities', {
      request_id: crypto.randomUUID(), expected_revision: 0,
      attributes: { display_name: '工程师', identification: '同名外部顾问', kind: 'person' },
    })
    await reviewLayouts(device, origin + project, owner, chapter.raw_text, other)
    assert.deepEqual(await suggestions(), rows)
    return
  }
  if (counter) {
    assert.deepEqual((await read(edges + item)).items.map(edge => edge.id), [earlier.id])
    const source = studio + project + '/story-evidence/relation/' + contested.id
    const report = await read(source)
    const fact = report.items.find(row => row.field === 'semantic')
    assert.equal(fact.pending, true)
    const against = fact.groups.find(group => group.stance === 'against')
    assert.ok(report.citations[against.sources[0].request_id].sentence.includes('工程师的眼镜'))
    const page = await device()
    page.setDefaultTimeout(8000)
    const click = name => page.getByRole('button', { name, exact: true }).click()
    await page.goto(origin + project + '?tab=chapters')
    await click(/车间 · 编辑章节/)
    await click('故事理解')
    await click(/查看差异/)
    await page.getByText(/同范围实质反证/).first().waitFor()
    const resolve = process.argv.includes('--resolve')
    const review = async (action, reason) => {
      const panel = page.locator('article .story-evidence').first()
      if (!await panel.evaluate(element => element.open)) await panel.getByText('关系事实依据').click()
      await panel.getByText('核对反证与人工决定').click()
      await panel.getByLabel('处理方式').selectOption(action)
      if (action === 'phase') await panel.getByLabel('判断适用条件').fill('1970至1975年')
      await panel.getByLabel('说法或决定依据').fill(reason)
      await panel.getByRole('button', { name: '保存核对决定' }).click()
      await panel.getByText(reason, { exact: true }).waitFor()
    }
    if (resolve) {
      await review('keep', '保留原值不能抵消反证')
      assert.deepEqual((await read(edges + item)).items.map(edge => edge.id), [earlier.id])
    }
    await page.goto(origin + project + '?tab=story')
    await click('章节建议')
    await page.getByText(/同范围实质反证/).first().waitFor()
    await page.getByText(/陈叔的独有财产清单/).first().waitFor()
    await page.getByText(/区分变化与反证/).click()
    for (const reason of ['剧情变化', '后文揭示', '分析错判', '主动改设定', '来源失效']) {
      await page.getByText(reason, { exact: true }).first().waitFor()
    }
    if (resolve) {
      await page.getByText('关系事实依据', { exact: true }).first().click()
      await page.getByText('保留原值不能抵消反证', { exact: true }).waitFor()
      await review('phase', '早期独占与后期分开核对')
      assert.deepEqual((await read(edges + item)).items.map(edge => edge.id), [earlier.id])
    }
    await read(path, { title: '核对反证' }, 'PATCH')
    assert.equal((await read(source)).items.find(row => row.id === fact.id).groups.length, 2)
    assert.ok((await read(path)).understanding.events.some(row => row.action === '递给'))
    if (process.argv.includes('--delete')) {
      const plan = await read(path + '/deletion-preview')
      assert.equal(plan.items.find(item => item.id === fact.id)?.effect, '撤回反证')
      await read(path + '/deletion', { token: plan.token, settings: [] })
      const final = await read(source)
      assert.equal(final.items.find(item => item.id === fact.id).pending, false)
      assert.deepEqual(final.citations, {})
      if (resolve) {
        assert.equal(final.items.find(item => item.id === fact.id).blocked, true)
        assert.deepEqual((await read(edges + item)).items.map(edge => edge.id), [earlier.id])
      }
    }
    return
  }
  assert.equal(rows.length, 1)
  assert.equal(rows[0].value, '工程师 · 拥有 · 眼镜')
  assert.deepEqual((await read(edges + owner)).items, [])
  const page = await device({ hasTouch: true })
  page.setDefaultTimeout(8000)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await page.goto(origin + project + '?tab=chapters')
  await click(/车间 · 编辑章节/)
  await click('故事理解')
  await click(/查看差异/)
  await page.getByRole('button', { name: '采用关系' }).waitFor()
  const locate = page.getByRole('button', { name: '定位章内原句' })
  const original = page.getByRole('dialog', { name: '章内原句' })
  await locate.click()
  assert.equal(await original.locator('mark').innerText(), rows[0].excerpt)
  await page.keyboard.press('Escape')
  await original.waitFor({ state: 'hidden' })
  await page.goto(origin + project + '?tab=story')
  await click('章节建议')
  await page.setViewportSize({ width: 390, height: 844 })
  await locate.tap()
  assert.equal(await original.locator('mark').innerText(), rows[0].excerpt)
  assert.ok((await original.getByRole('article').innerText()).includes(chapter.raw_text))
  await original.getByRole('button', { name: '返回原条目' }).tap()
  await original.waitFor({ state: 'hidden' })
  assert.ok(await locate.evaluate(node => document.activeElement === node))
  await click('采用关系')
  const confirm = page.getByRole('dialog', { name: '采用关系' })
  assert.ok((await confirm.innerText()).includes('适用范围 · ' + rows[0].conditions.scope))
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
  await page.goto(origin + project + '?tab=story&identity=' + owner)
  await click('打开关系图谱')
  await page.locator('.story-graph canvas').first().waitFor()
  await page.locator('button.story-source').filter({ hasText: edge.id }).click()
  await page.getByText('关系事实依据', { exact: true }).click()
  await page.getByLabel('核对事实').selectOption(fact.id)
  await page.locator('.story-evidence summary.story-source').first().click()
  const input = page.getByLabel('显示名称', { exact: true }).first()
  await input.fill('未保存的工程师')
  await locate.tap()
  assert.equal(await original.locator('mark').innerText(), rows[0].excerpt)
  assert.ok((await original.getByRole('article').innerText()).includes(chapter.raw_text))
  await original.getByRole('button', { name: '返回原条目' }).tap()
  await original.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '未保存的工程师')
  assert.equal(await page.getByLabel('核对事实').inputValue(), fact.id)
  assert.equal((await read(path)).raw_text, chapter.raw_text)
  const controls = new URL('/test/runtime-controls', studio).href
  await read(controls, { subject: ['default', 'admin'], denied_chapter: chapter.id })
  await locate.tap()
  await original.getByText('原章已移除或无权查阅').waitFor()
  assert.ok(!(await original.innerText()).includes(rows[0].excerpt))
  await original.getByRole('button', { name: '返回原条目' }).tap()
  await original.waitFor({ state: 'hidden' })
  const relationPanel = page.locator('.story-relations .story-evidence')
  await relationPanel.getByText('原章出处暂不可读').waitFor()
  assert.ok(!(await relationPanel.innerText()).includes(rows[0].excerpt))
  assert.deepEqual((await read(evidenceUrl)).citations, {})
  assert.equal(await input.inputValue(), '未保存的工程师')
  await read(controls, { subject: ['default', 'admin'] })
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
    const correction = { role_changes: { ...changes, confirmation: plan.confirmation } }
    const loss = await read(path + '/source-preview', correction)
    assert.ok(loss.items.some(row => row.id === fact.id && row.effect === '失去最后支持'))
    assert.deepEqual(await read(evidenceUrl), disputed)
    await read(path, { ...correction, source_choice: { token: loss.token, settings: [] } }, 'PATCH')
    assert.equal((await read(evidenceUrl)).items.find(row => row.id === fact.id).pending, true)
    assert.deepEqual((await read(edges + id)).items, [])
    const [candidate] = await suggestions()
    assert.equal(candidate.peer_id, id)
    assert.equal(candidate.decision, '')
  }
}
