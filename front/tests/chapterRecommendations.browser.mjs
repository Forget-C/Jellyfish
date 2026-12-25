import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const scope = process.argv.includes('--scope')
const impact = scope || process.argv.includes('--impact')
const names = ['林渡', '付宁', '李辉', '陈明']
const identities = names.map((name, i) => ({
  name, excerpt: name, unit: 1, reason: '姓名和职业明示',
  attributes: { kind: 'person', identification: ['工程师', '律师', '护士', '校长'][i] },
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-recommend-', port: scope ? 35842 : impact ? 35841 : 35815, apiPort: scope ? 38842 : impact ? 38841 : 38815,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const story = '/projects/canvas-project'
  const people = studio + story + '/story-identities'
  const path = studio + '/chapters/recommend'
  const create = (index, identification, person) => send(people, {
    request_id: crypto.randomUUID(), expected_revision: person?.revision ?? 0, identity_id: person?.id,
    attributes: { display_name: names[index], kind: 'person', identification },
  })
  const targets = []
  for (const [i, row] of identities.entries()) targets.push(await create(i, row.attributes.identification))
  await create(3, '主任')
  const project = await device()
  await project.goto(origin + story + '?tab=story')
  await project.getByText(/工程师/).first().waitFor()
  const raw_text = identities.map(row => row.attributes.identification + row.name).join('和') + '见面。'
  await send(studio + '/chapters', { id: 'recommend', project_id: 'canvas-project', title: '见面', index: 97, raw_text })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + story + '?tab=chapters')
    await button(/见面 · 编辑章节/).click()
    await button('故事理解').click()
  }
  await open()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 4').waitFor({ timeout: 20000 })
  await button('故事身份').click()
  await button('确认本章').click()
  const dialog = page.getByRole('dialog', { name: '确认本章' })
  await button('选择明确匹配').click({ timeout: 4000 })
  const options = dialog.getByRole('checkbox', { name: /推荐关联/ })
  assert.equal(await options.count(), 3)
  await dialog.getByText(/陈明.*多解/).waitFor()
  await dialog.getByRole('checkbox', { name: /推荐关联.*付宁/ }).uncheck()
  await button('确认所选关联到草稿').click()
  assert.ok(!(await send(path)).understanding.project_matches?.length)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const matches = async () => (await send(path)).understanding.project_matches.map(row => row.project_identity_id).sort()
  assert.deepEqual(await matches(), [targets[0].id, targets[2].id].sort())
  await open()
  await button('分析设置').click()
  const accepted = page.waitForResponse(r => r.url().endsWith('/recommend/analysis/tasks'))
  await button('重新分析全文身份').click()
  assert.equal((await accepted).status(), 201)
  await button('取消分析').waitFor({ state: 'hidden', timeout: 20000 })
  const { task_id } = (await (await accepted).json()).data
  const completed = await send(api + '/api/v1/film/tasks/' + task_id + '/result')
  assert.equal(completed.status, 'succeeded')
  assert.deepEqual(await matches(), [targets[0].id, targets[2].id].sort())
  const preview = () => send(path + '/identity-preview', { role_changes: { edits: {}, selections: [] } })
  const subject = studio + story + '/story-evidence/identity/' + targets[1].id
  const identity = (await send(subject)).items.find(row => row.field === 'identity')
  await send(subject + '/review', {
    request_id: crypto.randomUUID(), fact_id: identity.id, expected_count: 0, action: 'exclude',
    reason: '另有其人', scope: identity.scope,
  })
  const excluded = (await preview()).evidence.find(row => row.name === '付宁')
  assert.ok(!excluded.recommendation)
  assert.match(excluded.project_review, /另有其人/)
  if (impact) {
    await send(studio + '/chapters', { id: 'similar', project_id: 'canvas-project', title: '同名', index: 98, raw_text })
    await page.goto(origin + story + '?tab=chapters')
    await button(/同名 · 编辑章节/).click()
    await button('故事理解').click()
    await button('分析设置').click()
    await button('仅全文身份').click()
    await button('自动身份 4').waitFor({ timeout: 20000 })
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
  }
  const revised = await create(0, '校长', targets[0])
  await project.reload()
  await project.getByText(/校长/).first().waitFor()
  if (impact) {
    const before = await send(path)
    const requests = []
    for (const tab of [project, page]) tab.on('request', req => {
      if (req.method() !== 'GET' && req.url().includes('/api/') && !req.url().endsWith('/identity-preview')) requests.push(req.url())
    })
    await open()
    await button('旧章影响').click()
    const local = page.getByRole('dialog', { name: '旧章影响' })
    await local.getByText(/仅同名/).waitFor()
    const expected = await local.innerText()
    await page.keyboard.press('Escape')
    await local.waitFor({ state: 'hidden' })
    const trigger = project.getByRole('button', { name: '旧章影响' })
    await trigger.click({ timeout: 4000 })
    const list = project.getByRole('dialog', { name: '旧章影响' })
    await list.getByText(/林渡.*工程师/).first().waitFor()
    assert.match(await list.innerText(), /校长/)
    assert.doesNotMatch(await list.innerText(), /李辉/)
    assert.equal(await list.innerText(), expected)
    if (scope) {
      const select = name => list.getByRole('checkbox', { name })
      await select(/见面.*林渡/).check({ timeout: 3000 })
      await list.getByText(/已选 1 章 · 1 个问题/).waitFor()
      await select(/同名.*林渡/).check()
      await list.getByText(/已选 2 章 · 2 个问题/).waitFor()
      await list.getByRole('button', { name: '确认范围' }).click()
      assert.match(await list.innerText(), /预计 2 个任务/)
      assert.match(await list.innerText(), /每章上限.*3 次请求/)
      assert.match(await list.innerText(), /整批上限.*144 次请求/)
      assert.match(await list.innerText(), /保护人工决定/)
      await list.getByRole('button', { name: '取消选择' }).click()
      assert.equal(await list.innerText(), expected)
    }
    await list.getByRole('button', { name: '回到原处' }).first().click()
    await project.waitForURL(/edit=recommend/)
    await project.waitForFunction(() => {
      const el = document.activeElement
      return el instanceof HTMLTextAreaElement && el.value.slice(el.selectionStart, el.selectionEnd) === '林渡'
    })
    if (scope) {
      const control = name => project.getByRole('button', { name, exact: true })
      const text = project.getByRole('textbox', { name: '章节原文', exact: true })
      await text.fill(raw_text + '本机新增。')
      await control('故事理解').click()
      await control('旧章影响').click()
      const choose = list.getByRole('checkbox', { name: /见面.*林渡/ })
      await choose.check()
      const confirm = list.getByRole('button', { name: '确认范围' })
      await list.getByText(/检测到本机稿/).waitFor({ timeout: 3000 })
      assert.ok(await confirm.isDisabled())
      assert.doesNotMatch(await list.innerText(), /本机新增/)
      await list.getByRole('button', { name: '使用正式稿' }).click()
      await confirm.click()
      await list.getByText('范围已确认，尚未执行').waitFor()
      await list.getByRole('button', { name: '排除此章' }).click()
      assert.ok(!(await choose.isChecked()))
      await choose.check()
      await list.getByRole('button', { name: '先去保存' }).click()
      await list.waitFor({ state: 'hidden' })
      if (await control('编辑原文').isVisible()) await control('编辑原文').click()
      assert.equal(await text.inputValue(), raw_text + '本机新增。')
    }
    assert.deepEqual(await send(path), before)
    assert.deepEqual(requests, [])
  }
  const review = await preview()
  assert.match(review.evidence.find(row => row.name === '林渡').project_review, /核对/)
  assert.deepEqual(review.evidence.find(row => row.name === '李辉').project_ids, [targets[2].id])
  const restored = await create(0, '工程师', revised)
  assert.ok(!(await preview()).evidence.find(row => row.name === '林渡').project_review)
  if (impact) assert.deepEqual(await send(studio + '/chapters/project-impacts?project_id=canvas-project'), [])
  const split = studio + story + '/story-splits'
  const target = { identity_id: restored.id }
  const plan = await send(split + '/preview', target)
  await send(split, {
    ...target, basis: plan.basis, request_id: crypto.randomUUID(), names: ['林甲', '林乙'], retain: 0,
    assignments: { ...Object.fromEntries(plan.chapters.map(row => [row.id, 0])),
      [restored.facts.find(row => row.field === 'identification').id]: 0 },
  })
  const after = (await preview()).evidence
  assert.match(after.find(row => row.name === '林渡').project_review, /拆分/)
  assert.ok(!after.find(row => row.name === '李辉').project_review)
  assert.deepEqual((await send(path + '/project-differences')).filter(row => row.kind === '关联')
    .map(row => row.target), [targets[0].id])
  console.log('已核对取消、排除、重析、反证与目标拆分')
} finally {
  await cleanup()
}
