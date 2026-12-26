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
  const expand = () => dialog.getByRole('button', { name: '查看明细' }).click()
  await expand()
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
  const confirm = () => dialog.getByRole('button', { name: '确认新建并关联' }).click()
  if (process.argv.includes('--replay')) {
    const { replayChapter } = await import('./chapterReceiptReplay.mjs')
    return replayChapter({ device, studio, path, before, identities, dependent })
  }
  const receipts = process.argv.includes('--receipts')
  if (receipts) {
    await choice(/新建身份 · 林渡/).check()
    await choice(/独立提交 · 林渡/).check()
    edits[ids.工程师][0].name = '外场'
    const changed = await read(path + '/identity-preview', { role_changes: { edits } })
    await read(path, { role_changes: { edits, confirmation: changed.confirmation } }, 'PATCH')
    const receipt = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('/project-updates'))
    await confirm()
    await dialog.getByText(/林渡 · 已生效/).waitFor()
    await dialog.getByText(/未生效.*重新核对/).waitFor()
    const request = await receipt
    const saved = await read(path + '/history')
    const original = (await read(people)).items
    assert.deepEqual(original.map(row => row.attributes.display_name), ['林渡'])
    // 不使用 POST 响应，按请求号独立查询原结果及当前状态。
    const body = request.postDataJSON()
    const duplicate = { request_id: crypto.randomUUID(), groups: [body.groups[0], body.groups[0]] }
    assert.equal((await page.request.post(request.url(), { data: duplicate })).status(), 422)
    const invalid = { request_id: crypto.randomUUID(), groups: [{ token: '0'.repeat(64), action: '暂缓', reason: '其他决定' }] }
    assert.equal((await page.request.post(request.url(), { data: invalid })).status(), 422)
    const lookup = path + '/project-updates/' + body.request_id + '?project_id=' + chapter.project_id
    const result = await read(lookup)
    assert.deepEqual(result.results.map(row => row.applied), [true, false])
    assert.equal(result.current_history_id, saved[0].id)
    assert.equal((await page.request.post(request.url(), { data: body })).status(), 200)
    assert.equal((await page.request.post(request.url(), { data: { ...body, groups: body.groups.slice(1) } })).status(), 409)
    assert.deepEqual(await read(path + '/history'), saved)
    const undo = studio + project + '/story-changes/undo'
    const changes = await read(undo)
    const evidence = studio + project + '/story-evidence/identity/' + original[0].id
    const citations = await read(evidence)
    await click('重新核对未生效项')
    await expand()
    await choice(/新建身份 · 工程师/).check()
    await choice(/新建身份 · 眼镜/).check()
    await choice(/故事角色 · 工程师 · 外场/).check()
    await choice(/工程师 · 拥有 · 眼镜/).check()
    await confirm()
    await dialog.getByText(/已新建并关联/).waitFor()
    assert.deepEqual((await read(lookup)).results, result.results)
    assert.notEqual((await read(lookup)).current_history_id, result.current_history_id)
    assert.equal((await read(path + '/history')).length, saved.length + 1)
    assert.deepEqual(await read(undo), changes)
    assert.deepEqual(await read(evidence), citations)
    // 独立新请求在收到响应头后关闭连接，不消费成功响应体。
    const remaining = (await read(path + '/identity-proposals')).find(row => row.name === '阿旧')
    const lost = { request_id: crypto.randomUUID(), groups: [{ identities: [{ token: remaining.token, selected: [] }], dependent: [] }] }
    const response = await fetch(path + '/project-updates?project_id=' + chapter.project_id, {
      method: 'POST', body: JSON.stringify(lost), headers: { 'Content-Type': 'application/json' },
    })
    await response.body.cancel()
    const found = await read(lookup.replace(body.request_id, lost.request_id))
    assert.equal(found.results[0].applied, true)
    assert.equal(found.current_matches[ids.阿旧], found.results[0].created[ids.阿旧])
    assert.equal((await read(path + '/history')).length, saved.length + 2)
    assert.equal((await page.request.post(request.url(), { data: lost })).status(), 200)
    assert.equal((await read(path + '/history')).length, saved.length + 2)
    assert.deepEqual(await read(undo), changes)
  } else await confirm()
  await dialog.getByText(/已新建并关联/).waitFor()
  assert.equal((await submit({ identities, dependent })).status(), 409)
  const rows = (await read(people)).items
  assert.equal(rows.length, receipts ? 4 : 2)
  const engineer = rows.find(row => row.attributes.display_name === '工程师')
  const glasses = rows.find(row => row.attributes.display_name === '眼镜')
  assert.deepEqual(engineer.roles.map(row => row.name), [receipts ? '外场' : '车间外'])
  const edges = studio + project + '/story-relations/'
  const [edge] = (await read(edges + engineer.id)).items
  assert.deepEqual((await read(edges + glasses.id)).items, [edge])
  assert.equal(edge.semantic, 'owns')
  assert.equal((await read(path)).understanding.project_matches.length, receipts ? 4 : 2)
  await page.goto(origin + project + '?tab=story')
  await click('章节建议')
  await page.getByText(/工程师 · 拥有 · 眼镜/).first().waitFor()
}
