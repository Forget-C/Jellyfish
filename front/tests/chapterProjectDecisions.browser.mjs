import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const adopt = process.argv.includes('--adopt')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-decisions-', port: adopt ? 35822 : 35820, apiPort: adopt ? 38822 : 38820,
})
try {
  const page = await device()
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
  for (const [index, name] of ['林工', '林工'].entries()) {
    const title = index ? '晚班' : '早班'
    const raw_text = name + '遇到路人。大家都叫他老林。'
    const source_identities = [name, '路人'].map((excerpt, i) => ({
      name: excerpt, id: 'local-' + i, source: 'manual', mentioned_only: false,
      start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt,
    }))
    const id = crypto.randomUUID()
    await send(chapters, { id, project_id, index: index + 1, title, raw_text, source_identities })
    const path = chapters + '/' + id
    const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
    const [local] = (await preview({ selections: [] })).evidence
    const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
    const { confirmation } = await preview(changes)
    await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
    rows.push({ name, title, path })
  }
  assert.deepEqual(await send(people), initial)

  const inbox = chapters + '/project-suggestions?project_id=' + project_id
  const fromChapter = () => send(rows[0].path + '/project-differences')
  const first = (await fromChapter())[0]
  assert.deepEqual(await send(inbox), [first, ...(await send(rows[1].path + '/project-differences'))])
  await page.goto(origin + story + '?tab=story')
  await button('章节建议').click()
  await button('查看明细').click()
  await page.getByText(/第 1 章/).first().waitFor()
  await page.getByText(/第 2 章/).first().waitFor()
  const review = page.getByRole('dialog', { name: '项目资料核对' })
  const decide = async (action, reason) => {
    const name = action === '暂缓' ? /暂\s*缓/ : action
    await review.getByRole('button', { name, exact: true }).first().click()
    const confirmation = page.getByRole('dialog', { name, exact: true })
    await confirmation.getByRole('textbox').fill(reason)
    assert.ok((await send(inbox)).every(item => item.decision_reason !== reason))
    await confirmation.getByRole('button', { name: '确认决定' }).click()
    await confirmation.waitFor({ state: 'hidden' })
  }
  await decide('暂缓', '核对晚班')
  assert.equal((await fromChapter())[0].decision, '暂缓')
  await page.goto(origin + story + '?tab=chapters')
  await button(/早班 · 编辑章节/).click()
  await page.getByLabel('章节名称', { exact: true }).fill('修订早班')
  await button('故事理解').click()
  await button('仅确认本章').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await send(rows[0].path)).title, '修订早班')
  assert.deepEqual(await send(people), initial)
  assert.deepEqual((await send(inbox)).map(row => row.decision), ['暂缓', ''])
  await button('查看差异 · 1').click()
  await review.getByText(/核对晚班/).first().waitFor()
  await decide('拒绝本次', '本章不用此称呼')
  await page.goto(origin + story + '?tab=story')
  await button('章节建议').click()
  await review.getByText('待处理 · 1').waitFor()
  await review.getByText('已处理 · 1').click()
  await review.getByText(/本章不用此称呼/).waitFor()
  await decide('明确排除', '全项目排除此称呼')
  assert.deepEqual((await send(inbox)).map(row => row.decision), ['明确排除', '明确排除'])
  const post = (token, action, reason) => page.request.post(rows[0].path + '/suggestion-decisions?project_id=' + project_id,
    { data: { token, action, reason } })
  assert.equal((await post(first.token, '暂缓', '迟到')).status(), 409)
  const blocked = (await fromChapter())[0]
  if (adopt) assert.equal((await post(blocked.token, '采用称谓', '跳过排除')).status(), 409)
  assert.equal((await post(blocked.token, '暂缓', '绕过')).status(), 409)
  assert.equal((await post(blocked.token, '修订决定', '   ')).status(), 422)
  await page.goto(origin + story + '?tab=chapters')
  await button(/早班 · 编辑章节/).click()
  await button('故事理解').click()
  await button('查看已处理').click()
  await review.getByText(/全项目排除此称呼/).waitFor()
  await decide('修订决定', '重新核对项目称呼')
  assert.equal((await fromChapter())[0].decision, '拒绝本次')
  assert.equal((await send(inbox))[1].decision, '')
  await send(rows[0].path, { title: '重命名早班' }, 'PATCH')
  assert.equal((await fromChapter())[0].decision, '拒绝本次')
  const { source_identities } = await send(rows[0].path)
  source_identities[0].aliases = [{ start: 12, end: 14, excerpt: '老林', conditions: '夜班' }]
  await send(rows[0].path, { source_identities }, 'PATCH')
  assert.equal((await fromChapter()).find(row => row.value === '老林').decision, '')
  assert.deepEqual(await send(people), initial)
  await page.goto(origin + story + '?tab=chapters')
  await button(/晚班 · 编辑章节/).click()
  await button('故事理解').click()
  await button('查看差异 · 1').click()
  const [prior] = await send(rows[1].path + '/project-differences')
  await decide('仅保留本章', '保留晚班原句')
  await page.goto(origin + story + '?tab=story')
  await button('章节建议').click()
  await review.getByText('待处理 · 1').waitFor()
  await review.getByText('已处理 · 2').click()
  await review.getByText(/保留晚班原句/).waitFor()
  const evening = rows[1].path
  const retry = token => page.request.post(evening + '/suggestion-decisions?project_id=' + project_id,
    { data: { token, action: '暂缓', reason: '重放' } })
  assert.equal((await retry(prior.token)).status(), 409)
  const kept = (await send(inbox)).find(row => row.chapter_index === 2)
  assert.equal(kept.decision, '仅保留本章')
  assert.equal((await retry(kept.token)).status(), 409)
  const revised = (await send(evening)).source_identities
  revised[0].name = '林工程师'
  await send(evening, { source_identities: revised }, 'PATCH')
  const [restated] = await send(evening + '/project-differences')
  assert.equal(restated.value, '林工程师')
  assert.equal(restated.decision, '仅保留本章')
  assert.deepEqual(await send(people), initial)
  revised[0].aliases = [{ start: 12, end: 14, excerpt: '老林', conditions: '晚班' }]
  await send(evening, { source_identities: revised }, 'PATCH')
  const independent = await send(evening + '/project-differences')
  assert.deepEqual(independent.map(row => [row.value, row.decision]), [['林工程师', '仅保留本章'], ['老林', '']])
  if (adopt) {
    const adoptAlias = token => page.request.post(evening + '/suggestion-decisions?project_id=' + project_id,
      { data: { token, action: '采用称谓', reason: '采用称谓' } })
    const unsaved = await page.request.post(evening + '/suggestion-decisions?project_id=' + project_id, {
      data: { token: independent[1].token, action: '采用称谓', reason: '本机改稿', value: '小林' },
    })
    assert.equal(unsaved.status(), 422)
    assert.equal((await adoptAlias(kept.token)).status(), 409)
    assert.equal((await adoptAlias(restated.token)).status(), 409)
    assert.deepEqual(await send(people), initial)
    await page.goto(origin + story + '?tab=chapters')
    await button(/晚班 · 编辑章节/).click()
    await button('故事理解').click()
    await button('查看差异 · 1').click()
    await decide('采用称谓', '按晚班原句采用')
    assert.equal((await adoptAlias(independent[1].token)).status(), 409)
    const evidence = studio + story + '/story-evidence/identity/' + engineer.id
    const report = await send(evidence)
    const alias = report.items.find(row => row.value === '老林')
    assert.equal(alias.condition.note, '晚班')
    assert.equal(alias.origin, 'chapter')
    assert.equal(alias.groups.length, 1)
    assert.deepEqual(alias.groups[0].sources, [{ kind: 'identity', request_id: alias.decision_id }])
    assert.deepEqual((await send(people)).items[0].attributes.aliases, ['大林', '老林'])
    await page.goto(origin + story + '?tab=story')
    await button(/林先生.*车间工程师/).click()
    await page.getByText('身份事实依据', { exact: true }).click()
    await page.getByLabel('核对事实').selectOption(alias.id)
    await page.locator('.story-evidence summary.story-source').first().click()
    await page.getByText(/第 2 章.*大家都叫他老林。/).waitFor()
    await button('撤回此项出处').click()
    await page.getByText(/本项缺少完整支持/).waitFor()
    const after = (await send(evidence)).items.find(row => row.id === alias.id)
    assert.equal(after.pending, true)
    assert.equal(after.confirmation, 'confirmed')
    const other = (await send(evidence)).items.find(row => row.value === '大林')
    assert.equal(other.pending, false)
    assert.equal(after.validity, 'pending')
    const reuse = await page.request.post(evidence, { data: {
      request_id: crypto.randomUUID(), fact_id: other.id, stance: 'support', sources: alias.groups[0].sources,
    } })
    assert.equal(reuse.status(), 409)
  }
  assert.deepEqual(analysis, [])
} finally { await cleanup() }
