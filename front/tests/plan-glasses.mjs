import assert from 'node:assert/strict'

export async function checkGlasses({ page, button, send, read, target, path, studio, origin, role, controls, output, device }) {
  const before = await send(controls)
  const chapter = await read(path)
  const base = await read(target)
  const project_id = 'canvas-project'
  const props = studio + '/entities/prop'
  const prop = await send(props, { id: crypto.randomUUID(), project_id, name: '圆框眼镜' })
  const images = props + '/' + prop.id + '/images'
  const looks = studio + '/entities/character/' + role + '/looks'
  const project = await device({ viewport: { width: 1440, height: 900 } })
  const act = name => project.getByRole('button', { name, exact: true })
  const picture = async (name, color) => {
    await project.setContent('<body style="font-size:40px;background:' + color + '">' + name + '</body>')
    return { name: name + '.png', mimeType: 'image/png', buffer: await project.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const create = async (url, multipart) => {
    const response = await project.request.post(url, { multipart })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const look = await create(looks, { request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray') })
  const file = await picture('眼镜', 'orange')
  const { id: file_id } = await create(studio + '/files/upload', { file, project_id })
  const member = await send(images, { file_id, view_angle: 'FRONT' })
  const original = await read(images)
  const filePath = studio + '/files/' + file_id
  const count = async () => (await read(filePath)).usage_count
  const initial = await count()
  assert.equal(initial, 1)
  const open = async () => {
    await project.goto(origin + '/projects/canvas-project/roles/' + role + '/edit')
    await act('定妆照').click()
    await act('编辑定妆照').waitFor()
  }
  const save = async (tab, method, url, control) => {
    const response = tab.waitForResponse(r => r.request().method() === method && r.url().endsWith(new URL(url).pathname))
    await control.click()
    const receipt = await response
    assert.ok(receipt.ok(), await receipt.text())
    const result = (await receipt.json()).data
    const current = method === 'PUT' ? await read(target) : (await read(looks))[0]
    assert.deepEqual(result, current)
    console.log('verified', method, current.id, current.revision ?? current.name, await count())
    return current
  }
  const saveLook = () => save(project, 'PATCH', looks + '/' + look.id, act('保存定妆照'))
  const saveScene = () => save(page, 'PUT', target, button('保存用途'))
  const attach = async () => {
    await act('编辑定妆照').click()
    await project.getByRole('textbox', { name: '道具与配饰', exact: true }).fill('镜框完好，袖口别红线')
    await act('参考道具').click()
    await project.getByRole('dialog').last().getByText('项目资源', { exact: true }).click()
    await project.getByLabel('选择参考资源 圆框眼镜', { exact: true }).click()
    await act('正面 #' + member.id).click()
    await act('应用参考').click()
    const result = await saveLook()
    assert.deepEqual(result.references, [{ role: 'prop', source_kind: 'prop', source_id: prop.id, source_image_id: member.id, file_id, view_angle: 'FRONT' }])
    return result
  }
  await open()
  const attached = await attach()
  const edit = () => button('第 1 场 · 眼镜用途').click()
  await edit()
  await page.getByRole('checkbox', { name: '道具', exact: true }).check()
  await page.getByLabel('使用者', { exact: true }).fill('护士')
  const state = '摘下时镜框完好，落地后镜片摔碎'
  await page.getByLabel('本场差异').fill(state)
  await page.getByLabel('参考用途与待核实项').fill('仅用于摘下前的圆框')
  await button('选择项目参考图').click()
  await button('选用 眼镜').click()
  const linked = await saveScene()
  const design = plan => plan.object_designs.find(row => row.object_id === 'prop:drop')
  assert.equal(design(linked).reference_file_id, file_id)
  assert.equal(design(linked).variation, state)
  assert.deepEqual(design(linked).purposes, ['prop'])
  assert.equal(design(linked).reference_note, '仅用于摘下前的圆框')
  assert.equal(design(linked).scene_id, 's1')
  assert.equal(design(linked).relations[0].user, '护士')
  assert.equal(design(linked).relations[0].item_id, 'drop')
  assert.equal(await count(), initial + 2)
  const remove = async () => {
    await act('编辑定妆照').click()
    await act(/移除参考.*参考道具/).click()
  }
  await remove()
  await act('取消编辑').click()
  await act('放弃修改并离开').click()
  assert.deepEqual((await read(looks))[0], attached)
  await remove()
  const removed = await saveLook()
  assert.deepEqual(removed.references, [])
  assert.equal(removed.props, attached.props)
  assert.deepEqual(await read(target), linked)
  const protectedFile = async () => {
    assert.equal(await count(), initial + 1)
    assert.equal((await project.request.fetch(filePath + '?project_id=' + project_id, { method: 'DELETE' })).status(), 409)
    assert.deepEqual(await (await project.request.get(filePath + '/download')).body(), file.buffer)
  }
  await protectedFile()
  await page.reload()
  await button(base.name).click()
  await page.getByAltText('本场设计参考图').scrollIntoViewIfNeeded()
  await page.getByAltText('本场设计参考图').evaluate(image => image.decode())
  await page.screenshot({ path: output + '/scene.png' })
  const restored = await attach()
  const detach = async () => {
    await edit()
    assert.equal(await page.getByLabel('本场差异').inputValue(), state)
    await button('解除本处参考图').click()
  }
  await detach()
  await button(/^取\s*消$/).click()
  assert.deepEqual(await read(target), linked)
  await detach()
  const released = await saveScene()
  const remaining = { ...design(linked) }
  delete remaining.reference_file_id
  assert.deepEqual(design(released), remaining)
  assert.deepEqual((await read(looks))[0], restored)
  await protectedFile()
  await open()
  await project.locator('img[alt^="参考"][src*="' + file_id + '"]').scrollIntoViewIfNeeded()
  await project.locator('img[alt^="参考"][src*="' + file_id + '"]').evaluate(image => image.decode())
  await project.screenshot({ path: output + '/look.png' })
  await page.reload()
  await button(base.name).click()
  await edit()
  assert.equal(await page.getByLabel('本场差异').inputValue(), state)
  assert.equal(await button('解除本处参考图').count(), 0)
  assert.deepEqual(await read(images), original)
  assert.equal((await read(props + '/' + prop.id)).name, '圆框眼镜')
  assert.deepEqual(await read(target), released)
  assert.deepEqual((await read(path)).structured_script, chapter.structured_script)
  assert.deepEqual(released.structured_script, base.structured_script)
  const after = await send(controls)
  for (const key of ['calls', 'media_calls', 'analysis_calls']) assert.deepEqual(after[key], before[key])
  console.log({ prop: prop.id, file_id, chapter: chapter.id, initial })
}
