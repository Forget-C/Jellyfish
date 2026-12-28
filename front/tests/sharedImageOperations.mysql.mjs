import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t43-', port: 38443, apiPort: 39443,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const entities = studio + '/entities/'
  const file = image => studio + '/files/' + image.file_id
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const save = async (label, suffix, method) => {
    const pending = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === method)
    await click(label)
    const result = await pending
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data
  }
  const originals = async (image, input, uses) => {
    const response = await page.request.get(file(image) + '/download')
    assert.ok(response.ok())
    assert.deepEqual(await response.body(), input.buffer)
    assert.equal((await send(file(image))).usage_count, uses)
  }
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const actors = (await send(entities + 'actor')).items
  const pictures = async label => {
    const files = []
    for (const color of ['coral', 'cyan']) {
      await page.setContent('<body style="font-size:35px;background:' + color + '">' + label + color + '</body>')
      files.push({ name: label + color + '.png', mimeType: 'image/png',
        buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) })
    }
    return files
  }
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '归航', style: '真人都市' })
  const field = name => page.getByRole('textbox', { name, exact: true })
  for (const [kind, label, name] of [['scene', '场景', '码头'], ['prop', '道具', '渔网'], ['costume', '服装', '雨衣']]) {
    const inputs = await pictures(name)
    await page.goto(origin + '/assets?tab=' + kind)
    await button('新建' + label).first().click()
    await page.getByRole('button', { name: /^上传图片/ }).click()
    const form = page.getByRole('dialog', { name: '上传图片创建' })
    await form.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    await form.locator('input[type=file]').setInputFiles(inputs)
    await page.getByText('已上传 2 / 2 张').waitFor()
    const path = entities + kind
    const created = await save('创建', '/' + kind + '/image-source', 'POST')
    const url = path + '/' + created.id
    const images = async () => (await send(url + '/images')).items.sort((a, b) => a.id - b.id)
    const [first, second] = await images()
    assert.ok(first.is_primary && first.is_view_default && !second.is_primary && !second.is_view_default)
    await originals(first, inputs[0], 1)
    await originals(second, inputs[1], 1)
    const target = '/images/' + second.id
    const preview = button('预览正面图片 ' + second.id)
    const check = async () => {
      await preview.waitFor()
      assert.equal(await preview.getAttribute('aria-pressed'), 'true')
      const image = button('查看多角度图片').locator('img')
      await image.evaluate(node => node.decode())
      assert.ok((await image.getAttribute('src')).includes(second.file_id))
    }
    const details = origin + '/assets/' + kind + 's/' + created.id + '/edit'
    await page.goto(details)
    await preview.click()
    await check()
    await click('查看多角度图片')
    await save('设为主图正面图片 2', target, 'PATCH')
    await save('设为正面默认图 ' + second.id, target, 'PATCH')
    await page.reload()
    await check()
    const selected = await images()
    assert.deepEqual(selected, [{ ...first, is_primary: false, is_view_default: false },
      { ...second, is_primary: true, is_view_default: true }])
    const current = await send(url)
    assert.equal(current.name, name)
    assert.equal(current.origin, 'upload')
    assert.equal(current.details_editable, false)
    await click('添加详情')
    await click('继续编辑')
    await field('补充信息').fill('仅资产库保留')
    await save('保存设定', '/' + created.id, 'PATCH')
    assert.equal((await send(url)).supplementary_info, '仅资产库保留')
    const projectPage = origin + '/projects/' + project.id + '?tab=' + kind + 's'
    const choose = async () => {
      await page.goto(projectPage)
      await click('新建')
      assert.equal(await page.getByRole('button', { name: /^从演员选角/ }).count(), 0)
      await page.getByRole('button', { name: /^从资产库导入/ }).click()
      await click('选择' + name)
      await page.locator('.resource-import-pictures figure').nth(1).waitFor()
    }
    await choose()
    await click('返回')
    await click('放弃修改并离开')
    await button('导入').waitFor({ state: 'hidden' })
    assert.deepEqual((await send(path + '?project_id=' + project.id)).items, [])
    await choose()
    const imported = await save('导入', '/' + kind + '/image-source', 'POST')
    const local = path + '/' + imported.id
    const copy = await send(local)
    assert.equal(copy.origin, 'library')
    assert.equal(copy.source_id, created.id)
    assert.equal(copy.name, name)
    assert.ok(!copy.supplementary_info)
    await page.goto(projectPage)
    await click(name)
    await field('名称').fill(name + '项目')
    assert.ok(await field('补充信息').isDisabled())
    await save('保存设定', '/' + imported.id, 'PATCH')
    await page.goto(projectPage)
    await click(name + '项目')
    await button('进入资产库').waitFor()
    assert.equal(await button('更多操作').count(), 0)
    assert.equal(await button('用此演员新建制作角色').count(), 0)
    await click('进入资产库')
    await field('副本名称').fill(name + '再入库')
    const published = await save('确认入库', '/publish-to-library', 'POST')
    const library = path + '/' + published.id
    assert.equal((await send(local + '/publish-to-library', { name: name + '再入库' })).id, published.id)
    await page.goto(origin + '/assets/' + kind + 's/' + published.id + '/edit')
    await page.locator('input[value="' + name + '再入库"]').waitFor()
    const result = await send(library)
    assert.equal(result.origin, 'project')
    assert.equal(result.source_id, imported.id)
    assert.ok(!result.supplementary_info)
    assert.equal((await send(local)).name, name + '项目')
    const verifyCopies = async () => {
      const ids = new Set([first.file_id, second.file_id])
      for (const endpoint of [local, library]) {
        const copies = (await send(endpoint + '/images')).items.filter(row => row.file_id)
        assert.equal(copies.length, 2)
        assert.equal(copies.filter(row => row.is_primary).length, 1)
        for (const row of copies) {
          assert.equal(row.is_view_default, row.is_primary)
          assert.equal(row.view_angle, 'FRONT')
          await originals(row, inputs[Number(row.is_primary)], 1)
          ids.add(row.file_id)
        }
      }
      assert.equal(ids.size, 6)
    }
    await verifyCopies()
    console.log(kind, created.id, imported.id, published.id)
    assert.ok(await field('补充信息').isDisabled())
    await page.goto(details)
    assert.equal((await page.request.patch(url + target, { data: { view_angle: 'LEFT' } })).status(), 422)
    const invalid = { id: crypto.randomUUID(), name: '错误角度', images: [{ file_id: first.file_id, view_angle: 'UNKNOWN' }] }
    assert.equal((await page.request.post(path + '/image-source', { data: invalid })).status(), 422)
    assert.equal((await page.request.get(path + '/' + invalid.id)).status(), 404)
    const reference = { role: 'design', source_kind: kind, source_id: created.id, source_image_id: second.id,
      view_angle: 'FRONT', file_id: second.file_id }
    const wrong = { id: crypto.randomUUID(), name: '错误用途', references: [{ ...reference, role: 'identity' }] }
    assert.equal((await page.request.post(path, { data: wrong })).status(), 400)
    assert.equal((await page.request.get(path + '/' + wrong.id)).status(), 404)
    const owner = await send(path, { id: crypto.randomUUID(), name: name + '参考', references: [reference] })
    // 非人物图库没有逐图移除入口。直接核验公开移除契约，重开图库核对剩余成员。
    assert.equal((await page.request.delete(url + target)).status(), 409)
    assert.deepEqual(await images(), selected)
    await send(url + '/images/' + first.id, undefined, 'DELETE')
    await page.reload()
    await check()
    assert.deepEqual(await images(), [selected[1]])
    assert.deepEqual((await send(path + '/' + owner.id)).references, owner.references)
    await verifyCopies()
    assert.equal((await send(url)).supplementary_info, '仅资产库保留')
    await originals(first, inputs[0], 0)
    await originals(second, inputs[1], 2)
    assert.equal((await page.request.delete(file(second))).status(), 409)
    // 仅文字的非人物对象在两个方向都仍须先补图。
    const text = { id: crypto.randomUUID(), name: name + '无图', supplementary_info: '合成设定' }
    await send(path, text)
    const request = { id: crypto.randomUUID(), name: text.name, source_id: text.id, project_id: project.id }
    assert.equal((await page.request.post(path + '/image-source', { data: request })).status(), 422)
    const empty = path + '/' + request.id
    assert.equal((await page.request.get(empty)).status(), 404)
    await send(path, { ...text, id: request.id, project_id: project.id })
    assert.equal((await page.request.post(empty + '/publish-to-library', { data: { name: name + '无图入库' } })).status(), 422)
    assert.ok(!(await send(empty)).library_copy_id)

    // 项目资源列表只提供从库导入，直接上传走公开入口，回到项目调整两种选择。
    const uploads = []
    for (const file of inputs) {
      const response = await page.request.post(studio + '/files/upload', {
        multipart: { file, project_id: project.id, usage_kind: 'generation_upload' },
      })
      assert.ok(response.ok(), await response.text())
      uploads.push({ file_id: (await response.json()).data.id, view_angle: 'FRONT' })
    }
    const direct = { id: crypto.randomUUID(), project_id: project.id, name: name + '直传' }
    const data = { ...direct, images: uploads }
    if (kind === 'costume') {
      // 服装不支持项目图片建档，先建档再逐张添加。
      assert.equal((await page.request.post(path + '/image-source', { data })).status(), 422)
      assert.equal((await page.request.get(path + '/' + direct.id)).status(), 404)
      await send(path, direct)
      for (const upload of uploads) await send(path + '/' + direct.id + '/images', upload)
    } else {
      await send(path + '/image-source', data)
    }
    const directImages = async () => (await send(path + '/' + direct.id + '/images')).items.filter(row => row.file_id)
    const chosen = (await directImages()).find(row => row.file_id === uploads[1].file_id)
    assert.ok(!chosen.is_primary && !chosen.is_view_default)
    const reopen = async () => {
      await page.goto(projectPage)
      await click(name + '直传')
      await click('查看全部（2）')
      assert.equal(await page.getByRole('button', { name: /选角|定妆照|上传档案照/ }).count(), 0)
    }
    await reopen()
    await save('设为主图正面图片 2', '/images/' + chosen.id, 'PATCH')
    await save('设为正面默认图 ' + chosen.id, '/images/' + chosen.id, 'PATCH')
    await reopen()
    const final = await directImages()
    assert.equal(final.length, 2)
    for (const [index, upload] of uploads.entries()) {
      const image = final.find(row => row.file_id === upload.file_id)
      assert.equal(image.is_primary, index === 1)
      assert.equal(image.is_view_default, index === 1)
      assert.deepEqual(await (await page.request.get(file(image) + '/download')).body(), inputs[index].buffer)
    }
    assert.deepEqual(Object.keys((await send(file(chosen))).projects), [project.id])
  }
  assert.deepEqual((await send(entities + 'actor')).items, actors)
  const inputs = await pictures('工装')
  const role = await send(entities + 'character', { id: crypto.randomUUID(), project_id: project.id, name: '林渡' })
  const path = entities + 'character/' + role.id
  const openLooks = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await click('林渡')
    await click('定妆照')
  }
  await openLooks()
  await click('新建定妆照')
  await page.getByRole('textbox', { name: '套名' }).fill('工装')
  await page.getByLabel('上传图片', { exact: true }).setInputFiles(inputs)
  await page.getByText('已上传，尚未应用', { exact: true }).nth(1).waitFor()
  await click('保存定妆照')
  await page.getByRole('button', { name: '工装', pressed: true }).waitFor()
  const [look] = await send(path + '/looks')
  const first = look.images.find(row => row.is_primary)
  const second = look.images.find(row => !row.is_primary)
  assert.ok(first.is_view_default && !second.is_view_default)
  await originals(first, inputs[0], 1)
  await originals(second, inputs[1], 1)
  const row = image => page.getByRole('group').filter({ has: page.locator('img[src*="' + image.file_id + '"]') })
  await row(second).getByRole('button', { name: '设为主图' }).click()
  await row(second).getByText('主图', { exact: true }).waitFor()
  await row(second).getByRole('button', { name: '设为正面默认图' }).click()
  await row(second).getByText('视角默认').waitFor()
  const remove = async (image, status) => {
    await row(image).getByRole('button', { name: '移除图片' }).click()
    const receipt = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().endsWith('/images/' + image.id))
    await click('确认移除')
    assert.equal((await receipt).status(), status)
  }
  await remove(first, 200)
  await row(first).waitFor({ state: 'hidden' })
  const references = [{ file_id: second.file_id, role: 'identity' }]
  await send(path, { expected_references: [], references }, 'PATCH')
  await remove(second, 409)
  await page.getByText(/长期参考.*林渡/).waitFor()
  await openLooks()
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  await row(second).getByText('主图', { exact: true }).waitFor()
  await row(second).getByText('视角默认').waitFor()
  const [saved] = await send(path + '/looks')
  assert.equal(saved.id, look.id)
  assert.deepEqual(saved.images, [{ ...second, is_primary: true, is_view_default: true }])
  assert.deepEqual((await send(path + '/images')).items, [])
  const current = await send(path)
  assert.equal(current.default_actor_id, null)
  assert.equal(current.references[0].file_id, second.file_id)
  await originals(first, inputs[0], 0)
  assert.equal((await send(file(first))).usages[0].usage_kind, 'generation_upload')
  await originals(second, inputs[1], 2)
  assert.equal((await page.request.delete(file(second))).status(), 409)
  console.log('工装', saved.id, second.file_id)
  assert.deepEqual(await send(tasks), before)
} finally { await cleanup() }
