import assert from 'node:assert/strict'

export async function checkGroup({ device, origin, studio, read, chapter, ids }) {
  const path = studio + '/chapters/' + chapter.id
  const project = '/projects/' + chapter.project_id
  const people = studio + project + '/story-identities'
  const role = { id: 'outside', name: '车间外', traits: ['站在'], start: 0, end: 10,
    excerpt: '工程师一直站在车间外', scope: '车间', reason: '车间外的工程师' }
  const edits = { [ids.工程师]: [role] }
  const { confirmation } = await read(path + '/identity-preview', { role_changes: { edits } })
  await read(path, { role_changes: { edits, confirmation } }, 'PATCH')
  const page = await device()
  page.setDefaultTimeout(6000)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await page.goto(origin + project + '?tab=chapters')
  await click(/车间 · 编辑章节/)
  await click('故事理解')
  await click('新建项目身份')
  const dialog = page.getByRole('dialog', { name: '新建项目身份' })
  const choice = name => dialog.getByRole('checkbox', { name })
  await choice(/新建身份 · 工程师/).check()
  await choice(/新建身份 · 眼镜/).check()
  await choice(/故事角色 · 工程师 · 车间外/).check()
  await choice(/工程师 · 拥有 · 眼镜/).check()
  await choice(/新建身份 · 工程师/).uncheck()
  await dialog.getByText(/依赖该身份/).waitFor()
  assert.ok(await choice(/新建身份 · 眼镜/).isChecked())
  for (const item of [/故事角色 · 工程师 · 车间外/, /工程师 · 拥有 · 眼镜/]) {
    assert.ok(await choice(item).isDisabled())
    assert.ok(!await choice(item).isChecked())
  }
  await choice(/新建身份 · 工程师/).check()
  await choice(/故事角色 · 工程师 · 车间外/).check()
  await choice(/工程师 · 拥有 · 眼镜/).check()
  const url = path + '/identity-group'
  const dependencies = await read(url)
  const identities = (await read(path + '/identity-proposals'))
    .filter(row => ['工程师', '眼镜'].includes(row.name)).map(row => ({ token: row.token, selected: [] }))
  const dependent = dependencies.map(row => row.token)
  assert.equal(dependent.length, 2)
  const submit = data => page.request.post(url + '?project_id=' + chapter.project_id, { data })
  // 角色先写入，随后必需的关系无法采用，身份、关联、角色和章史必须一起回滚。
  const before = await read(path)
  const stale = [dependencies.find(item => item.role_id).token, '0'.repeat(64)]
  assert.equal((await submit({ identities, dependent: stale })).status(), 409)
  assert.equal((await submit({ identities: identities.slice(0, 1), dependent })).status(), 409)
  assert.equal((await read(path)).basis_version, before.basis_version)
  assert.deepEqual((await read(path)).understanding, before.understanding)
  assert.deepEqual((await read(people)).items, [])
  await dialog.getByRole('button', { name: '确认新建并关联' }).click()
  await dialog.getByText(/已新建并关联/).waitFor()
  assert.equal((await submit({ identities, dependent })).status(), 409)
  const rows = (await read(people)).items
  assert.equal(rows.length, 2)
  const engineer = rows.find(row => row.attributes.display_name === '工程师')
  const glasses = rows.find(row => row.attributes.display_name === '眼镜')
  assert.deepEqual(engineer.roles.map(row => row.name), ['车间外'])
  const edges = studio + project + '/story-relations/'
  const [edge] = (await read(edges + engineer.id)).items
  assert.deepEqual((await read(edges + glasses.id)).items, [edge])
  assert.equal(edge.semantic, 'owns')
  assert.equal((await read(path)).understanding.project_matches.length, 2)
  await page.goto(origin + project + '?tab=story')
  await click('章节建议')
  await page.getByText(/工程师 · 拥有 · 眼镜/).first().waitFor()
}
