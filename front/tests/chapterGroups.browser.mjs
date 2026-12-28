import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const append = process.argv.includes('--append')
const undo = process.argv.includes('--undo')
const reorganize = undo || process.argv.includes('--reorganize')
const restore = process.argv.includes('--restore')
const correct = restore || process.argv.includes('--correct')
const racing = process.argv.includes('--source-race')
const deleting = process.argv.includes('--delete')
const repeat = process.argv.includes('--repeat')
const revision = racing || append || deleting || repeat || reorganize || correct || process.argv.includes('--revision')
const offset = racing ? 53 : append ? 24 : restore ? 34 : undo ? 39 : deleting ? 33 : repeat ? 62 : reorganize ? 38 : correct ? 37 : revision ? 31 : 23
const { api, studio, origin, browser, device, cleanup, output } = await chapterDeliveryRuntime({
  env: { STORY_ACCESS_TEST: '1' },
  prefix: 'chapter-groups-', port: 35800 + offset, apiPort: 38800 + offset,
})
try {
  if (deleting) console.log(output)
  const context = deleting ? await browser.newContext() : undefined
  await context?.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = context ? await context.newPage() : await device()
  page.setDefaultTimeout(9000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const analysis = []
  page.on('request', request => {
    if (request.url().includes('/analysis/tasks')) analysis.push(request.url())
  })
  const project_id = 'canvas-project'
  const story = '/projects/' + project_id
  const people = studio + story + '/story-identities'
  const chapters = studio + '/chapters'
  const engineer = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林先生', kind: 'person', identification: '车间工程师', aliases: ['大林'] },
  })
  const initial = await send(people)
  const button = name => page.getByRole('button', { name, exact: true })
  const rows = []
  const name = '林先生'
  for (const [index, title] of ['早班', '晚班', '夜班', '原句复述'].entries()) {
    const shift = index === 3 ? '早班' : title
    const raw_text = name + '遇到路人。' + (repeat && !index ? '早班工友叫他老林。\n早班工友叫他老林。\n' : shift + '工友叫他老林。') + shift + '经理叫他小林。' + (correct ? '短发青年走进来。' : '')
    const source_identities = [name, '路人'].map((excerpt, i) => ({
      name: excerpt, id: 'local-' + i, source: 'manual', mentioned_only: false,
      start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt,
    }))
    source_identities[0].aliases = ['老林', '小林'].map(excerpt => ({
      excerpt, start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + 2,
      conditions: index === 2 ? '去年' : '今年',
    }))
    const id = crypto.randomUUID()
    await send(chapters, { id, project_id, index: correct ? [1, 3, 4, 5][index] : index + 1, title, raw_text, source_identities })
    const path = chapters + '/' + id
    const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
    const [local] = (await preview({ selections: [] })).evidence
    const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
    const { confirmation } = await preview(changes)
    await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
    rows.push({ name, title, path, raw_text })
  }
  const evidence = studio + story + '/story-evidence/identity/' + engineer.id
  const inbox = chapters + '/project-suggestions?project_id=' + project_id
  const proposals = (await send(inbox)).filter(row => row.value === '老林')
  const combine = other => page.request.post(rows[0].path + '/suggestion-decisions?project_id=' + project_id, {
    data: {
      token: proposals[0].token, action: '采用称谓', reason: '尝试混入其他来源', grouping: '各章独立支持',
      additional: [{ chapter_id: other.chapter_id, token: other.token }],
    },
  })
  assert.equal((await combine(proposals[2])).status(), 409)
  assert.equal((await combine(proposals[3])).status(), 409)
  assert.equal((await combine(proposals[0])).status(), 409)
  assert.deepEqual(await send(people), initial)
  await page.goto(origin + story + '?tab=chapters')
  await button(/早班 · 编辑章节/).click()
  await button('故事理解').click()
  await button('查看差异 · 2').click()
  await button('查看明细').click()
  await page.getByText(/第 1 章.*老林/).first().waitFor()
  for (const [index, mode] of ['各章独立支持', '各章须合读'].entries()) {
    await page.goto(origin + story + '?tab=story')
    await button('章节建议').click()
    await button('查看明细').click()
    const alias = index ? '小林' : '老林'
    const group = page.locator('fieldset').filter({ hasText: alias }).filter({ hasText: '今年' })
    await group.getByText(/第 1 章/).waitFor()
    await group.getByText(correct ? /第 3 章/ : /第 2 章/).waitFor()
    assert.equal(await group.getByText(correct ? /第 [45] 章/ : /第 [34] 章/).count(), 0)
    await group.getByRole('button', { name: mode }).click()
    const confirm = page.getByRole('dialog', { name: '采用称谓' })
    await confirm.getByRole('textbox').fill(mode)
    await confirm.getByRole('button', { name: '确认决定' }).click()
    await confirm.waitFor({ state: 'hidden' })
    const report = await send(evidence)
    const fact = report.items.find(row => row.value === alias)
    assert.deepEqual(fact.groups.map(g => g.sources.length), index ? [2] : [1, 1])
    assert.deepEqual(fact.groups.flatMap(g => g.sources.map(s => report.citations[s.request_id].chapter_index)), correct ? [1, 3] : [1, 2])
    const copy = fact.groups.at(-1).sources.at(-1)
    const duplicate = await page.request.post(evidence, { data: {
      request_id: crypto.randomUUID(), fact_id: report.items.find(row => row.value === '大林').id,
      stance: 'support', sources: [copy],
    } })
    assert.equal(duplicate.status(), 422)
    assert.deepEqual((await send(inbox)).filter(row => row.value === alias).map(row => row.decision),
      ['采用称谓', '采用称谓', '', ''])
    await page.goto(origin + story + '?tab=story')
    await button(/林先生.*车间工程师/).click()
    await page.getByText('身份事实依据', { exact: true }).click()
    await page.getByLabel('核对事实').selectOption(fact.id)
    await page.locator('.story-evidence summary.story-source').first().click()
    if (revision) continue
    await button('撤回此项出处').click()
    await page.getByText(/已更新出处/).waitFor()
    assert.equal((await send(evidence)).items.find(row => row.id === fact.id).pending, !!index)
  }
  if (racing) {
    const { checkSources } = await import('./chapterSourceRace.mjs')
    await checkSources({ rows, controls, evidence, inbox, chapters, engineer, project_id, send, device })
  } else if (append) {
    const extra = await send(rows[1].path)
    const raw_text = extra.raw_text.replaceAll('晚班', '交班')
    const id = crypto.randomUUID()
    await send(chapters, { id, project_id, index: 5, title: '交班', raw_text, source_identities: extra.source_identities })
    const path = chapters + '/' + id
    const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
    const [local] = (await preview({ selections: [] })).evidence
    const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
    const { confirmation } = await preview(changes)
    await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
    const before = await send(people)
    const aliases = await send(inbox)
    const alias = aliases.find(row => row.chapter_id === id && row.value === '老林')
    assert.equal(alias.kind, '追加出处')
    await page.goto(origin + story + '?tab=chapters')
    await button(/交班 · 编辑章节/).click()
    await page.getByLabel('章节名称', { exact: true }).fill('交班核对')
    await button('故事理解').click()
    const beforeConfirm = await send(evidence)
    await button('仅确认本章').click()
    await page.getByText('章节已保存').waitFor()
    assert.deepEqual(await send(evidence), beforeConfirm)
    await button('查看一致项').click()
    const article = page.locator('article').filter({ hasText: '「老林」' })
    await article.getByRole('button', { name: '追加出处' }).click()
    const modal = page.getByRole('dialog', { name: '追加出处' })
    await modal.getByRole('textbox').fill('交班时工友独立称呼')
    await modal.getByRole('button', { name: '确认决定' }).click()
    await modal.waitFor({ state: 'hidden' })
    const report = await send(evidence)
    const fact = report.items.find(row => row.value === '老林')
    assert.equal(fact.groups.length, 3)
    assert.ok(Object.values(report.citations).some(row => row.chapter_index === 5 && row.sentence.includes('交班工友')))
    assert.deepEqual(await send(people), before)
    const post = (item, action = '追加出处') => page.request.post(
      chapters + '/' + item.chapter_id + '/suggestion-decisions?project_id=' + project_id,
      { data: { token: item.token, action, reason: '重复或过时提交' } })
    assert.equal((await post(alias)).status(), 409)
    for (const chapter_index of [3, 4]) {
      const other = aliases.find(row => row.chapter_index === chapter_index && row.value === '老林')
      assert.equal((await post(other)).status(), 409)
    }
    const onlyHere = aliases.find(row => row.chapter_id === id && row.value === '小林')
    assert.ok((await post(onlyHere, '仅保留本章')).ok())
    assert.equal((await post(onlyHere)).status(), 409)
    const retained = (await send(inbox)).find(row => row.chapter_id === id && row.value === '小林')
    assert.equal((await post(retained)).status(), 409)
    const excluded = aliases.find(row => row.chapter_index === 4 && row.value === '小林')
    assert.ok((await post(excluded, '明确排除')).ok())
    assert.equal((await post(excluded)).status(), 409)
    assert.deepEqual(await send(evidence), report)
    await page.goto(origin + story + '?tab=story')
    await button('章节建议').click()
    await page.getByText(/已处理 ·/).click()
    await page.getByText(/交班时工友独立称呼/).first().waitFor()
  } else if (deleting) {
    const first = rows[0].path
    const before = await send(evidence)
    assert.equal((await page.request.delete(first)).status(), 409)
    const preview = await send(first + '/deletion-preview')
    assert.deepEqual(preview.items.map(row => [row.value, row.effect]).sort(),
      [['小林', '失去最后支持'], ['老林', '仍有独立支持']])
    const keep = preview.items.find(row => row.value === '小林')
    const post = settings => page.request.post(first + '/deletion', { data: { token: preview.token, settings } })
    assert.equal((await post([keep.id, crypto.randomUUID()])).status(), 409)
    assert.deepEqual(await send(evidence), before)
    assert.equal((await send(first)).raw_text, rows[0].raw_text)
    await page.goto(origin + story + '?tab=chapters')
    await button(/早班 · 编辑章节/).click()
    await button('故事理解').click()
    const modal = page.getByRole('dialog', { name: '删除章节' })
    const other = await page.context().newPage()
    await other.goto(origin + story + '?tab=chapters')
    await other.getByRole('button', { name: /早班 · 编辑章节/ }).click()
    for (const opened of [false, true]) {
      if (opened) {
        await button('预览删章').click()
        await modal.waitFor()
      }
      await other.getByRole('button', { name: '接管编辑' }).click()
      await button('接管编辑').waitFor()
      await modal.waitFor({ state: 'hidden' })
      assert.equal(await button('预览删章').count(), 0)
      assert.equal((await send(first)).raw_text, rows[0].raw_text)
      await button('接管编辑').click()
      await other.getByRole('button', { name: '接管编辑' }).waitFor()
      await button('故事理解').click()
    }
    await other.close()
    await page.setViewportSize({ width: 390, height: 700 })
    await button('预览删章').click()
    const step = modal.getByRole('button', { name: '逐项核对' })
    await step.press('Enter')
    await modal.getByRole('button', { name: '返回总览' }).press('Enter')
    assert.ok(await step.evaluate(el => document.activeElement === el))
    await modal.getByRole('button', { name: '查看明细' }).click()
    await modal.getByText(/仍有独立支持/).waitFor()
    await modal.getByRole('checkbox', { name: /小林/ }).check()
    await modal.getByRole('button', { name: /取\s*消/ }).click()
    assert.deepEqual(await send(evidence), before)
    await button('预览删章').click()
    await modal.getByRole('button', { name: '查看明细' }).click()
    await modal.getByRole('checkbox', { name: /小林/ }).check()
    await modal.getByRole('checkbox', { name: /老林/ }).check()
    await page.context().setOffline(true)
    await modal.getByRole('button', { name: '确认删除章节' }).click()
    await modal.getByText(/无法确认删除结果/).waitFor()
    await page.context().setOffline(false)
    await modal.getByRole('button', { name: '重新预览' }).click()
    await modal.getByRole('button', { name: '确认删除章节' }).waitFor()
    assert.ok(await modal.getByRole('checkbox', { name: /小林/ }).isChecked())
    assert.ok(await modal.getByRole('checkbox', { name: /老林/ }).isChecked())
    await modal.getByRole('checkbox', { name: /老林/ }).uncheck()
    await modal.getByRole('button', { name: '确认删除章节' }).click()
    await modal.waitFor({ state: 'hidden' })
    assert.equal((await page.request.get(first)).status(), 404)
    assert.equal((await page.request.get(first + '/history')).status(), 404)
    assert.equal((await page.request.get(first + '/outline-changes?project_id=' + project_id)).status(), 404)
    const outline = await send(chapters + '?project_id=' + project_id)
    assert.ok(!outline.items.some(row => row.index === 1))
    assert.ok(!(await send(inbox)).some(item => item.chapter_index === 1))
    const { send: reread } = storyboardRequests(await device(), controls)
    const after = await reread(evidence)
    console.log('删章出处', first, preview.token, after.items.map(item => [item.value, item.pending]))
    assert.ok(!JSON.stringify(after).includes('早班工友'))
    assert.deepEqual(Object.values(after.citations).map(c => c.chapter_index), [2, 2])
    const converted = after.items.find(row => row.id === keep.id)
    assert.equal(converted.pending, false)
    const restore = await page.request.post(evidence + '/source', { data: {
      request_id: crypto.randomUUID(), fact_id: keep.id, source: converted.withdrawn[0],
      withdrawn: false, expected_count: 1,
    } })
    assert.equal(restore.status(), 409)
    const forged = await page.request.post(evidence, { data: {
      request_id: crypto.randomUUID(), stance: 'support', fact_id: keep.id,
      sources: [{ kind: 'setting', request_id: crypto.randomUUID() }],
    } })
    assert.equal(forged.status(), 422)
    assert.ok(converted.groups.some(g => g.sources[0].kind === 'setting'))
    await page.goto(origin + story + '?tab=story')
    await button(/林先生.*车间工程师/).click()
    await page.getByText('身份事实依据', { exact: true }).click()
    await page.getByLabel('核对事实').selectOption(keep.id)
    await page.getByText(/独立项目设定/).first().waitFor()
    const second = rows[1].path
    const plan = await send(second + '/deletion-preview')
    await send(second + '/deletion', { token: plan.token, settings: [] })
    const final = await reread(evidence)
    assert.deepEqual(final.citations, {})
    assert.equal(final.items.find(item => item.value === '老林').pending, true)
    assert.equal(final.items.find(item => item.id === keep.id).pending, false)
  } else if (reorganize) {
    if (undo) {
      const removal = await send(people + '/remove/preview', { identity_id: engineer.id })
      assert.match(removal.blockers.join(' '), /解除或改派章节关联/)
      await assert.rejects(send(people + '/remove', {
        identity_id: engineer.id, basis: removal.basis, request_id: crypto.randomUUID(),
      }), /409/)
    }
    const lastYear = async () => (await send(inbox)).find(row => row.value === '老林' && row.chapter_index === 3)
    await send(rows[2].path + '/suggestion-decisions?project_id=' + project_id, {
      token: (await lastYear()).token, action: '明确排除', reason: '当年未使用该称谓',
    })
    const keep = await send(people, {
      request_id: crypto.randomUUID(), expected_revision: 0,
      attributes: { display_name: name, kind: 'person', identification: '林工' },
    })
    const plan = await send(people + '/merge/preview', { keep: keep.id, absorb: engineer.id })
    assert.deepEqual(plan.chapters.map(item => item.index), [1, 2, 3, 4])
    const read = async index => (await send(rows[index].path)).understanding.project_matches
    assert.equal((await read(0))[0].project_identity_id, engineer.id)
    await page.goto(origin + story + '?tab=chapters')
    await button(/早班 · 编辑章节/).click()
    await button('故事理解').click()
    await button('故事身份').click()
    await button('确认本章').click()
    const chapter = page.getByRole('dialog', { name: '确认本章' })
    const card = chapter.getByRole('article').filter({ has: page.getByRole('checkbox', { name: /身份.*林先生/ }) })
    await card.getByText('查看明细').click()
    await card.getByRole('button', { name: '查看关联身份' }).click()
    await card.getByRole('button', { name: '拆分身份' }).click()
    const split = page.getByRole('dialog', { name: '拆分身份' })
    await split.getByLabel(/归属 第 4 章/).waitFor()
    assert.equal((await read(0))[0].project_identity_id, engineer.id)
    await page.goto(origin + story + '?tab=story')
    await button(/林先生.*林工/).click()
    await button('合并身份').click()
    const merge = page.getByRole('dialog')
    await merge.getByLabel('被合入身份').selectOption(engineer.id)
    await button('预览合并').click()
    await merge.getByText(/第 4 章/).waitFor()
    await merge.getByLabel('辨识说明').selectOption('keep')
    await button('确认合并').click()
    await merge.waitFor({ state: 'hidden' })
    assert.equal((await read(0))[0].project_identity_id, keep.id)
    assert.equal((await send(people + '/' + engineer.id)).merged_into, keep.id)
    assert.equal((await lastYear()).decision, '明确排除')
    const separation = studio + story + '/story-splits'
    const preview = await send(separation + '/preview', { identity_id: keep.id })
    const assignments = Object.fromEntries(preview.facts
      .filter(f => !['identity', 'kind', 'display_name', 'category'].includes(f.field)).map(f => [f.id, 0]))
    for (const link of preview.chapters) assignments[link.id] = link.index === 1 ? 1 : 0
    await assert.rejects(send(separation, {
      identity_id: keep.id, request_id: crypto.randomUUID(), basis: preview.basis,
      names: ['林工', '林医生'], retain: 0, assignments,
    }), /409/)
    assert.equal((await read(0))[0].project_identity_id, keep.id)
    await button('拆分身份').click()
    await split.getByLabel('身份名称 2').fill('另一个林先生')
    for (const selector of await split.locator('select[aria-label^="归属"]').all()) {
      const label = await selector.getAttribute('aria-label')
      await selector.selectOption(label.includes('第 3 章') ? '1' : label.includes('第 4 章') ? 'pending' : '0')
    }
    await button('预览拆分').click()
    await button('确认提交').click()
    await split.waitFor({ state: 'hidden' })
    const [receipt] = await send(studio + story + '/story-splits/' + keep.id)
    assert.equal(receipt.results[0].id, keep.id)
    assert.equal((await read(2))[0].project_identity_id, receipt.results[1].id)
    assert.equal((await read(3)).length, 0)
    const past = await send(rows[2].path + '/history')
    assert.deepEqual(past.slice(0, 3).map(row => row.understanding.project_matches[0].project_identity_id),
      [receipt.results[1].id, keep.id, engineer.id])
    assert.equal((await send(rows[2].path)).raw_text, rows[2].raw_text)
    await page.goto(origin + story + '?tab=chapters')
    await button(/夜班 · 编辑章节/).click()
    await button('故事理解').click()
    await button('故事身份').click()
    await button('确认本章').click()
    await card.getByText('查看明细').click()
    await card.getByText(new RegExp(receipt.results[1].id)).first().waitFor()
    if (undo) {
      const history = studio + story + '/story-changes/undo'
      const plan = await send(history + '/' + receipt.request_id)
      assert.equal(plan.items[0].status, 'ready', plan.items[0].reason)
      await card.getByRole('button', { name: '查看关联身份' }).click()
      await card.getByRole('button', { name: '撤销操作' }).click()
      const modal = page.getByRole('dialog', { name: '撤销操作' })
      await modal.getByRole('button', { name: '预览撤销' }).first().click()
      await modal.getByText(/第 4 章/).first().waitFor()
      await button('确认撤销').click()
      await modal.getByText(/已撤销 1/).waitFor()
      for (const i of [0, 1, 2, 3]) assert.equal((await read(i))[0].project_identity_id, keep.id)
      assert.equal((await lastYear()).decision, '明确排除')
      assert.equal((await send(rows[2].path)).raw_text, rows[2].raw_text)
      await page.goto(origin + story + '?tab=story')
      await button(/林先生.*林工/).click()
      await button('移除身份').click()
      const removal = page.getByRole('dialog', { name: '核对移除影响' })
      await removal.getByText(/先解除或改派章节关联/).waitFor()
      assert.equal(await button('确认移除').isDisabled(), true)
      await button('解除全部章节关联').click()
      await removal.waitFor({ state: 'hidden' })
      for (const i of [0, 1, 2, 3]) assert.equal((await read(i)).length, 0)
      const [entry] = await send(history)
      assert.match(entry.title, /解除章节关联/)
      const revert = await send(history + '/' + entry.change_id)
      await send(history, { change_id: entry.change_id, request_id: crypto.randomUUID(),
        selected: [entry.change_id], basis: revert.basis })
      for (const i of [0, 1, 2, 3]) assert.equal((await read(i))[0].project_identity_id, keep.id)
      assert.equal((await send(evidence.replace(engineer.id, keep.id))).items.find(f => f.value === '老林').pending, true)
      const latest = await send(people + '/remove/preview', { identity_id: keep.id })
      const unlink = await send(people + '/unlink', {
        identity_id: keep.id, request_id: crypto.randomUUID(), basis: latest.basis,
      })
      const old = await send(history + '/' + unlink.change_id)
      const last = rows[3].path
      const deletion = await send(last + '/deletion-preview')
      await send(last + '/deletion', { token: deletion.token, settings: [] })
      await assert.rejects(send(history, { change_id: unlink.change_id, request_id: crypto.randomUUID(),
        selected: [unlink.change_id], basis: old.basis }), /409/)
      assert.equal((await send(history + '/' + unlink.change_id)).items[0].status, 'blocked')
      assert.equal((await page.request.get(last)).status(), 404)
    }
  } else if (correct) {
    const doctor = await send(people, {
      request_id: crypto.randomUUID(), expected_revision: 0,
      attributes: { display_name: name, kind: 'person', identification: '急诊医生' },
    })
    const { path, raw_text } = rows[1]
    const before = await send(rows[0].path)
    const preview = role_changes => send(path + '/identity-preview', { role_changes })
    const excerpt = '短发青年'
    const stage = { edits: { 'local-0': [{
      id: 'young', name: '青年', traits: ['短发'], start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt, scope: '初遇', reason: '回忆',
    }] } }
    await send(path, { role_changes: { ...stage, confirmation: (await preview(stage)).confirmation } }, 'PATCH')
    const [local] = (await preview({ edits: {}, selections: [] })).evidence
    const changes = { edits: {}, project_matches: { [local.key]: doctor.id }, correct_from: engineer.id }
    await assert.rejects(preview({ ...changes, project_matches: { [local.key]: crypto.randomUUID() } }), /404/)
    await assert.rejects(preview({ ...changes, project_matches: { [local.key]: doctor.id, extra: engineer.id } }), /422/)
    const plan = await preview(changes)
    assert.equal(plan.reason, '改派本章身份')
    assert.equal(plan.evidence[0].correction.sources.length, 2)
    assert.equal((await send(path)).understanding.project_matches[0].project_identity_id, engineer.id)
    await assert.rejects(preview({ ...changes, correct_from: doctor.id }), /409/)
    await send(people, { request_id: crypto.randomUUID(), identity_id: doctor.id, expected_revision: doctor.revision,
      attributes: { ...doctor.attributes, identification: '门诊医生' } })
    await assert.rejects(send(path, { role_changes: { ...changes, confirmation: plan.confirmation } }, 'PATCH'), /409/)
    await page.goto(origin + story + '?tab=chapters')
    await button(/晚班 · 编辑章节/).click()
    await button('故事理解').click()
    await button('故事身份').click()
    await button('确认本章').click()
    const dialog = page.getByRole('dialog', { name: '确认本章' })
    const card = dialog.getByRole('article').filter({ has: page.getByRole('checkbox', { name: /身份.*林先生/ }) })
    await card.getByText('查看明细').click()
    await card.getByRole('button', { name: '改派本章身份' }).click()
    await card.getByRole('button', { name: '查找项目身份' }).click()
    await card.getByRole('radio', { name: /门诊医生/ }).check()
    const review = page.getByRole('dialog', { name: '核对本章改派' })
    await button('预览改派').click()
    await review.getByText(/撤回.*老林/).first().waitFor()
    await review.getByText(/撤回.*小林/).first().waitFor()
    await review.getByText(/角色.*青年.*初遇/).waitFor()
    await review.getByRole('button', { name: /取\s*消/ }).click()
    assert.equal((await send(path)).understanding.project_matches[0].project_identity_id, engineer.id)
    await button('预览改派').click()
    await review.getByRole('button', { name: '确认改派到草稿' }).click()
    await button('撤销待保存关联').waitFor()
    await button('保存').click()
    await button('确认保存章节').click()
    await page.getByText('章节已保存').waitFor()
    const saved = await send(path)
    assert.deepEqual(saved.understanding.project_matches.map(row => row.project_identity_id), [doctor.id])
    assert.equal(saved.raw_text, raw_text)
    assert.equal(saved.project_id, project_id)
    assert.deepEqual(await send(rows[0].path), before)
    const facts = (await send(evidence)).items
    assert.equal(facts.find(f => f.value === '老林').pending, false)
    assert.equal(facts.find(f => f.value === '小林').pending, true)
    const pending = (await send(inbox)).filter(row => row.chapter_index === 3)
    assert.equal(pending.find(row => row.value === '老林').target, doctor.id)
    assert.equal(pending.find(row => row.value === '青年').target, doctor.id)
    await page.goto(origin + story + '?tab=story')
    await button('章节建议').click()
    await button('查看明细').click()
    await page.getByText(/第 3 章.*老林/).first().waitFor()
    if (restore) {
      const history = () => send(path + '/history')
      const [prior] = await history()
      const change = { edits: {}, project_matches: { [local.key]: engineer.id }, correct_from: doctor.id }
      await send(path, { role_changes: { ...change, confirmation: (await preview(change)).confirmation } }, 'PATCH')
      const formal = await send(path)
      const graph = await send(people)
      const support = await send(evidence)
      await page.goto(origin + story + '?tab=chapters')
      await button(/晚班 · 编辑章节/).click()
      await button('版本历史').click()
      await button(new RegExp('比较记录 #' + prior.id + ' ·')).click()
      assert.equal(await page.getByRole('textbox', { name: '记录 · 章节原文' }).isEditable(), false)
      await button('整条恢复到草稿').click()
      await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
      await button('故事理解').click()
      assert.deepEqual(await send(path), formal)
      assert.deepEqual(await send(evidence), support)
      assert.deepEqual(await send(people), graph)
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      const restored = await send(path)
      assert.equal(restored.project_id, project_id)
      assert.equal((await history())[0].restored_from, prior.id)
      assert.deepEqual(restored.understanding.project_matches, [])
      assert.deepEqual(restored.understanding.pending_project_matches, prior.understanding.project_matches)
      assert.deepEqual(await send(evidence), support)
      assert.deepEqual(await send(people), graph)
      const differences = await send(path + '/project-differences')
      assert.deepEqual(differences.map(row => [row.kind, row.target]), [['关联', doctor.id]])
      const confirmed = { edits: {}, project_matches: { [local.key]: engineer.id } }
      await send(path, { role_changes: { ...confirmed, confirmation: (await preview(confirmed)).confirmation } }, 'PATCH')
      assert.ok(!(await send(path + '/project-differences')).some(row => row.kind === '关联'))
      assert.deepEqual(await send(evidence), support)
    } else {
      const history = studio + story + '/story-changes/undo'
      const [entry] = await send(history)
      assert.match(entry?.title ?? '', /关联调整/)
      const stale = await send(history + '/' + entry.change_id)
      await send(path, { title: '补录的晚班' }, 'PATCH')
      await assert.rejects(send(history, { change_id: entry.change_id, request_id: crypto.randomUUID(),
        selected: [entry.change_id], basis: stale.basis }), /409/)
      const revert = await send(history + '/' + entry.change_id)
      assert.equal(revert.items[0].status, 'choice')
      await send(history, { change_id: entry.change_id, request_id: crypto.randomUUID(),
        selected: [entry.change_id], basis: revert.basis })
      assert.equal((await send(path)).understanding.project_matches[0].project_identity_id, engineer.id)
      assert.equal((await send(path)).title, '补录的晚班')
      assert.equal((await send(evidence)).items.find(f => f.value === '小林').pending, true)
    }
  } else if (repeat) {
    const { path, raw_text } = rows[0]
    await send(path, { raw_text: raw_text.replace('早班工友叫他老林。\n', '') }, 'PATCH')
    const report = await send(evidence)
    const alias = report.items.find(row => row.value === '老林')
    assert.equal(alias.withdrawn.length, 1)
    assert.equal(alias.pending, false)
    assert.equal(report.citations[alias.withdrawn[0].request_id], undefined)
    assert.equal(report.items.find(row => row.value === '小林').withdrawn.length, 0)
  } else if (process.argv.includes('--settings')) {
    const { path, raw_text } = rows[0]
    const history = await send(path + '/history')
    const changed = raw_text.replace('经理叫他', '经理不叫他')
    await page.goto(origin + story + '?tab=chapters')
    await button(/早班 · 编辑章节/).click()
    await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(changed)
    const dialog = page.getByRole('dialog', { name: '改稿影响' })
    await button('保存').click()
    await dialog.getByRole('checkbox', { name: /小林/ }).check()
    await dialog.getByRole('button', { name: /取\s*消/ }).click()
    assert.deepEqual(await send(path + '/history'), history)
    assert.equal((await send(path)).raw_text, raw_text)
    await button('保存').click()
    await dialog.getByRole('checkbox', { name: /小林/ }).check()
    await button('确认保存章节').click()
    await page.getByText('章节已保存').waitFor()
    const item = (await send(evidence)).items.find(row => row.value === '小林')
    assert.equal(item.pending, false)
    assert.ok(item.groups.some(group => group.sources[0].kind === 'setting'))
    assert.equal((await send(path)).raw_text, changed)
    assert.equal((await send(path + '/history')).length, history.length + 1)
  } else if (revision) {
    const { path, raw_text } = rows[0]
    await page.goto(origin + story + '?tab=chapters')
    await button(/早班 · 编辑章节/).click()
    await page.getByRole('textbox', { name: '章节原文', exact: true }).fill('未保存的彻底改写。')
    assert.equal((await send(path)).raw_text, raw_text)
    const original = (await send(evidence)).items.find(row => row.value === '小林')
    assert.equal(original.pending, false)
    assert.equal(original.withdrawn.length, 0)
    const shifted = '旁白。\n' + raw_text
    await send(path, { raw_text: shifted }, 'PATCH')
    const report = await send(evidence)
    for (const alias of ['老林', '小林']) {
      const fact = report.items.find(row => row.value === alias)
      assert.equal(fact.pending, false)
      assert.equal(report.citations[fact.groups[0].sources[0].request_id].start, shifted.indexOf(alias))
    }
    await page.goto(origin + story + '?tab=story')
    await button(/林先生.*车间工程师/).click()
    await page.getByText('身份事实依据', { exact: true }).click()
    await page.getByLabel('核对事实').selectOption(original.id)
    await page.locator('.story-evidence summary.story-source').first().click()
    await page.getByText('#' + (shifted.indexOf('小林') + 1) + '「早班经理叫他小林。」').waitFor()
    const readFact = async alias => (await send(evidence)).items.find(row => row.value === alias)
    const duplicate = shifted + '早班工友叫他老林。'
    await send(path, { raw_text: duplicate }, 'PATCH')
    const independent = await readFact('老林')
    assert.equal(independent.withdrawn.length, 1)
    assert.equal(independent.pending, false)
    assert.equal((await send(evidence)).citations[independent.withdrawn[0].request_id], undefined)
    assert.equal((await readFact('小林')).withdrawn.length, 0)
    const changed = duplicate.replace('经理叫他', '经理不叫他')
    const access = async denied => assert.ok((await page.request.post(controls, {
      data: { denied_story_project: denied ? project_id : null },
    })).ok())
    await access(true)
    const refused = await page.request.patch(path, { data: { raw_text: changed, expected_basis_version: (await send(path)).basis_version } })
    assert.equal(refused.status(), 409)
    await access(false)
    assert.equal((await send(path)).raw_text, duplicate)
    assert.equal((await readFact('小林')).pending, false)
    const change = { raw_text: changed, expected_basis_version: (await send(path)).basis_version }
    assert.equal((await page.request.patch(path, { data: change })).status(), 409)
    const loss = await send(path + '/source-preview', change)
    assert.deepEqual(loss.items.map(item => item.value), ['小林'])
    assert.equal((await send(path)).raw_text, duplicate)
    const wrong = { token: loss.token, settings: [crypto.randomUUID()] }
    assert.equal((await page.request.patch(path, { data: { ...change, source_choice: wrong } })).status(), 409)
    await send(path, { ...change, source_choice: { token: loss.token, settings: [] } }, 'PATCH')
    assert.equal((await readFact('小林')).pending, true)
    const second = rows[1]
    const excerpt = '晚班经理叫他小林。'
    await send(second.path, { source_explanations: [{
      id: 'correction', excerpt, text: '这里的小林指路人', policy_version: 2,
      source_version: createHash('sha256').update(second.raw_text).digest('hex'),
    }] }, 'PATCH')
    assert.equal((await readFact('小林')).withdrawn.length, 2)
    assert.equal((await readFact('老林')).pending, false)
    const { source_identities } = await send(second.path)
    const [moved] = source_identities[0].aliases.splice(0, 1)
    source_identities[1].aliases = [moved]
    const last = await send(second.path + '/source-preview', { source_identities })
    assert.deepEqual(last.items.map(item => item.value), ['老林'])
    await send(second.path, { source_identities, source_choice: { token: last.token, settings: [] } }, 'PATCH')
    assert.equal((await readFact('老林')).pending, true)
    const stale = await page.request.post(evidence + '/source', { data: {
      request_id: crypto.randomUUID(), fact_id: independent.id,
      source: independent.withdrawn[0], withdrawn: false, expected_count: 2,
    } })
    assert.equal(stale.status(), 409)
  }
  assert.deepEqual(analysis, [])
} finally { await cleanup() }
