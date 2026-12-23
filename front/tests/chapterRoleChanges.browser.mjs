import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, createAndReadChapter, storyboardRequests } from './browser-runtime.mjs'

const lines = ['青年林渡向未来的自己伸手。', '老年林渡拄着手杖回应：“你好。”', '林渡转身。', '阿青回头。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '跨时相见',
  roles: [
    { name: '青年', scope: '过去', reason: '青年本人', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '未来', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '阶段未说明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '过客' }]
const references = ['伸手', '回应', '转身'].map((excerpt, i) => ({
  excerpt, role: '动作主体', reason: '本句主语', targets: [0], evidence: [lines[i]],
  certainty: '已确定', origin: '原文明示', role_index: i < 2 ? i : undefined,
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-role-references-', port: 15136, apiPort: 18136,
  env: { STORY_ACCESS_TEST: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('时间之门')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  const check = async (name, responseName = '老年') => {
    await button('伸手【林渡·' + name + '】').waitFor()
    await button('回应【林渡·' + responseName + '】').waitFor()
    await button('转身【林渡·阶段未定】').press('Escape')
  }
  await check('青年')
  const { chapter, saved } = await createAndReadChapter(page, studio, send)
  assert.equal(saved.raw_text, raw)
  const [lin] = saved.understanding.identity_reading.identities
  const [young, old] = lin.roles
  assert.deepEqual(lin.roles.map(role => role.traits), [[], ['手杖']])
  assert.deepEqual(saved.understanding.references.map(r => [r.start, r.targets, r.role_id]), [
    [10, [lin.id], young.id], [22, [lin.id], old.id], [33, [lin.id], null],
  ])
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  assert.deepEqual(JSON.parse(controls.analysis_calls[1]).identities[0].roles, lin.roles)
  const path = studio + '/chapters/' + chapter.id
  const projectPath = studio + '/projects/canvas-project/story-identities'
  const projectPeople = []
  for (const display_name of ['林渡', '老林']) {
    projectPeople.push(await send(projectPath, {
      request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, kind: 'person' },
    }))
  }
  const previewPath = path + '/identity-preview'
  const options = await send(previewPath, { role_changes: { edits: {}, selections: [] } })
  const key = options.evidence.find(row => row.kind === 'identity' && row.name === '林渡').key
  const match = { edits: {}, project_matches: { [key]: projectPeople[0].id } }
  const { confirmation } = await send(previewPath, { role_changes: match })
  await send(path, { role_changes: { ...match, confirmation } }, 'PATCH')
  const production = studio + '/entities/character/object-browser-character'
  const character = await send(production)
  assert.equal(character.id, 'object-browser-character')
  const photos = await send(production + '/images')
  assert.equal(photos.items[0].file_id, 'object-browser-image')
  const draft = path + '/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(draft + query)
  const cross = () => send(draft + '/cross-scene-objects' + query)
  await send(draft + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 'a', title: '相见', span: { start: 0, end: raw.length } }] }, 'PUT')
  await send(api + '/test/runtime-controls', { organization_sources: {
    [raw]: [{ kind: 'character', name: '林渡', excerpt: lines[0], description: '过去' }],
  } })
  await send(draft + '/object-batch' + query, { revision: (await read()).revision,
    request_id: crypto.randomUUID(), targets: { a: null } })
  for (let i = 0; i < 100; i++) {
    const status = (await read()).object_task_statuses.a
    if (status === 'succeeded') break
    assert.notEqual(status, 'failed')
    await delay(150)
  }
  const objects = await cross()
  const [object] = objects.items
  const selectImage = async selected => send(draft + '/candidate-edits' + query, { revision: (await cross()).revision, changes: {
    a: { task_id: object.task_id, items: { [object.candidate.id]: {
      story_id: object.candidate.id, reference_changed: true,
      asset_id: selected ? character.id : null, image_file_id: selected ? 'object-browser-image' : null,
    } } },
  } }, 'PUT')
  await selectImage(true)
  const plan = (await cross()).items
  assert.match(JSON.stringify(plan), /object-browser-image/)
  const before = await send(path)
  const dialog = page.getByRole('dialog', { name: '故事角色', exact: true })
  const field = name => dialog.getByRole('textbox', { name, exact: true })
  const open = async () => {
    await page.goto(url)
    await button(/时间之门 · 编辑章节/).click()
    await button('故事角色').click()
  }
  const save = async () => {
    await button('确认到草稿').click()
    await button('关闭角色').click()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    return (await send(path)).understanding
  }
  const merge = async () => {
    await button('编辑老年').click()
    await button('合并到青年').click()
    await field('角色名称').fill('穿越者')
    await field('角色出处').fill(lines.slice(0, 2).join('\n'))
    await button('预览影响').click()
    for (const word of ['伸手', '回应', '转身.*待核对', '已有方案.*object-browser-character.*object-browser-image', projectPeople[0].id]) {
      await dialog.getByText(new RegExp(word)).first().waitFor()
    }
  }
  await open()
  const request = page.waitForResponse(response => response.url().endsWith('/identity-preview') && response.ok())
  await merge()
  const preview = await request
  const change = preview.request().postDataJSON()
  const mergeToken = (await preview.json()).data.confirmation
  const setProduction = denied => send(api + '/test/runtime-controls', { denied_production_project: denied ? 'canvas-project' : '' })
  await setProduction(true)
  const denied = await page.request.post(previewPath, { data: change })
  assert.equal(denied.status(), 403)
  assert.doesNotMatch(await denied.text(), /object-browser-character|object-browser-image/)
  const update = { role_changes: { ...change.role_changes, confirmation: mergeToken }, expected_basis_version: before.basis_version }
  assert.equal((await page.request.patch(path, { data: update })).status(), 403)
  assert.deepEqual((await send(path)).understanding, before.understanding)
  await setProduction(false)
  await selectImage(false)
  assert.equal((await page.request.patch(path, { data: update })).status(), 409)
  await selectImage(true)
  await button('取消预览').click()
  assert.deepEqual((await send(path)).understanding, before.understanding)
  await merge()
  const merged = await save()
  assert.deepEqual(merged.references.map(r => r.role_id), [young.id, young.id, null])
  assert.equal(merged.story_roles[lin.id].roles.length, 1)
  await open()
  await button('编辑穿越者').click()
  await button('拆分角色').click()
  await field('角色名称').first().fill('青年')
  await field('角色出处').first().fill(lines[0])
  await field('角色名称').last().fill('老年')
  await field('阶段描述').last().fill('来自未来')
  await field('适用剧情范围').last().fill('未来')
  await field('角色出处').last().fill(lines[1])
  await field('阶段特征').last().fill('手杖')
  await button('预览影响').click()
  const split = await save()
  const stages = split.story_roles[lin.id].roles
  assert.deepEqual(stages.map(r => r.traits), [[], ['手杖']])
  assert.deepEqual(split.references.map(r => r.role_id), [young.id, stages[1].id, null])
  await open()
  const reassign = async () => {
    await button('编辑老年').click()
    await dialog.getByRole('combobox', { name: '纠正所属身份' }).click()
    await page.getByText(/改归阿青/).last().click()
    await button('预览影响').click()
    await dialog.getByText(/回应.*待核对/).waitFor()
  }
  await reassign()
  await send(path, { condensed_text: '另一窗口的修改' }, 'PATCH')
  await button('确认到草稿').click()
  await dialog.getByText(/预览已失效/).waitFor()
  await button('取消预览').click()
  await open()
  await reassign()
  await button('确认到草稿').click()
  await button('撤销角色调整').click()
  await button('编辑老年').waitFor()
  await reassign()
  const moved = await save()
  const qing = saved.understanding.identity_reading.identities[1]
  assert.deepEqual(moved.story_roles[qing.id].roles, [stages[1]])
  assert.deepEqual(moved.references.map(r => [r.targets, r.role_id]), [
    [[lin.id], young.id], [[lin.id], null], [[lin.id], null],
  ])
  assert.deepEqual(moved.identity_reading, saved.understanding.identity_reading)
  assert.deepEqual(moved.project_matches, before.understanding.project_matches)
  assert.deepEqual(await send(production), character)
  assert.deepEqual(await send(production + '/images'), photos)
  assert.deepEqual((await cross()).items, plan)
  assert.deepEqual((await send(projectPath)).items.find(row => row.id === projectPeople[0].id), projectPeople[0])
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 2)
} finally {
  await cleanup()
}
