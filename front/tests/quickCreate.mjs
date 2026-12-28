import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

// 按项目对应的公开流程建立明确关联，验证建档不会顺带设为默认。
export async function linkQuickRole({ people, path, send, lin }) {
  const person = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', kind: 'person', identification: '穿越者' },
    role: { name: '青年', stage: '青年', plot_scope: '穿越时', traits: ['短发'], evidence: '林家手稿', confirmation: 'confirmed' },
  })
  const inspect = role_changes => send(path + '/identity-preview', { role_changes })
  const { evidence } = await inspect({ edits: {}, selections: [] })
  for (const [i, id] of [person.id, person.roles[0].id].entries()) {
    const option = evidence.find(row => row.owner === lin.id && (i ? row.role_id === lin.roles[0].id : row.kind === 'identity'))
    const change = { edits: {}, project_matches: { [option.key]: id } }
    const { confirmation } = await inspect(change)
    await send(path, { role_changes: { ...change, confirmation } }, 'PATCH')
  }
}

export async function checkQuickCreate({ page, button, target, character, read, baseline, people, send, controls, output, writes, path, device }) {
  const record = (file, value) => writeFileSync(output + '/' + file + '.json', JSON.stringify(value, null, 2))
  const before = await send(controls)
  record('received', before)
  record('baseline', baseline)
  const list = async () => (await read(character + '?project_id=canvas-project')).items
  const initial = await list()
  const chapter = await read(path)
  const [person] = (await read(people)).items
  const projectPath = people.slice(0, people.lastIndexOf('/'))
  const snapshot = () => Promise.all([people, projectPath + '/story-relations/' + person.id,
    projectPath + '/role-casting/' + person.id + '?role_id=' + person.roles[0].id].map(url => read(url)))
  const original = await snapshot()
  record('project-before', original)
  assert.equal(original[2].default_id, null)
  const open = () => button(/选用制作角色.*青年林渡/).first().click()
  const drawer = page.getByRole('dialog', { name: '新建制作角色' })
  const field = name => drawer.getByRole('textbox', { name, exact: true })
  const start = async name => {
    await button('快捷创建角色').click({ timeout: 5000 })
    await drawer.locator('input[value="青年林渡"]:enabled').waitFor()
    assert.equal(await field('名称').inputValue(), '青年林渡')
    assert.equal(await field('角色设定').inputValue(), '林渡 · 青年\n稳定外貌 · 短发\n视觉要求 · 现实')
    if (name === '待取消') await page.screenshot({ path: output + '/prefill.png' })
    await field('名称').fill(name)
    await field('角色设定').fill('青年船长，短发，蓝衣')
  }
  const create = async name => {
    await start(name)
    const receipt = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
    await drawer.getByRole('button', { name: '保存设定' }).click()
    const role = (await (await receipt).json()).data
    record(name, role)
    assert.equal(role.name, name)
    assert.equal(role.description, '青年船长，短发，蓝衣')
    assert.ok(!role.default_actor_id)
    assert.deepEqual((await read(character + '/' + role.id + '/images')).items.filter(image => image.file_id), [])
    await button('加入项目候选').waitFor()
    assert.deepEqual(await read(character + '/' + role.id), role)
    await page.getByText('项目角色已创建 · ' + name + ' · ' + role.id.slice(0, 8), { exact: true }).waitFor()
    return role
  }
  const apply = async () => {
    const response = page.waitForResponse(r => r.url().endsWith('/shooting-plans/' + baseline.id) && r.request().method() === 'PUT')
    await button('本场选用').click()
    return response
  }
  try {
    await open()
    await start('待取消')
    await drawer.getByRole('button', { name: '返回', exact: true }).click()
    await button('放弃修改并离开').click()
    assert.deepEqual(await list(), initial)
    const role = await create('青年船长')
    assert.deepEqual(await read(target), baseline)
    await page.screenshot({ path: output + '/created.png' })
    const response = await apply()
    const plan = (await response.json()).data
    record('applied', plan)
    assert.deepEqual(await read(target), plan)
    const expected = structuredClone(baseline)
    expected.revision++
    const use = expected.production_objects.flatMap(row => row.uses).find(row => row.participant_id === 'p2')
    Object.assign(use, { character_id: role.id, character_name: role.name })
    assert.deepEqual(plan, expected)
    await open()
    const second = await create('另一位船长')
    const { scene_character, ...base } = response.request().postDataJSON()
    assert.equal(scene_character.character_id, role.id)
    const latest = await send(target, { ...base, revision: plan.revision, name: '新修订' }, 'PUT')
    const rejected = await apply()
    record('rejected', await rejected.json())
    assert.equal(rejected.status(), 409)
    await page.getByText('本场选用失败，已创建的项目角色仍保留。').waitFor()
    assert.deepEqual(await read(target), latest)
    assert.deepEqual(await read(character + '/' + second.id), second)
    const project = await device()
    await project.goto(new URL('/projects/canvas-project?tab=roles', page.url()).href)
    await project.getByRole('button', { name: second.name, exact: true }).click()
    const settings = project.getByRole('textbox', { name: '角色设定', exact: true })
    await project.locator('textarea').filter({ hasText: second.description }).first().waitFor()
    assert.equal(await settings.inputValue(), second.description)
    await project.screenshot({ path: output + '/project.png' })
    const saved = await snapshot()
    record('project-after', saved)
    assert.deepEqual(saved, original)
    assert.deepEqual((await read(path)).structured_script, chapter.structured_script)
    assert.deepEqual(writes, [])
    console.log(plan.id, role.id, second.id, rejected.status())
  } finally {
    const after = await send(controls)
    record('after', after)
    await page.screenshot({ path: output + '/final.png' })
    for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  }
}
