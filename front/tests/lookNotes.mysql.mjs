import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 'jellyfish-s05a4-t26-', port: 25262, apiPort: 25263,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const bytes = new Map()
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const actor = await create('actor', '江涛')
  const role = entities + 'character/' + (await create('character', '林渡')).id
  await assignActor(send, role, actor.id)
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const reference = async (source_kind, resource, color, view_angle = 'FRONT') => {
    const file = await picture(resource.name + view_angle, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    const member = await send(entities + source_kind + '/' + resource.id + '/images', { file_id, view_angle })
    return { file_id, role: source_kind,
      source_kind, source_id: resource.id, source_image_id: member.id, view_angle }
  }
  const coat = await reference('costume', await create('costume', '大衣'), 'orange')
  const side = await reference('costume', { name: '大衣', id: coat.source_id }, 'blue', 'LEFT')
  const primary = ref => send(entities + 'costume/' + ref.source_id + '/images/' + ref.source_image_id, { is_primary: true }, 'PATCH')
  await primary(coat)
  const temporary = await reference('prop', await create('prop', '暂借雨伞'), 'pink')
  const glasses = await reference('prop', await create('prop', '圆框眼镜'), 'lime')
  await send(entities + 'prop/' + glasses.source_id, { prop_type: '剧情道具', supplementary_info: '用眼镜辨认失踪者' }, 'PATCH')
  await send(role, { references: [glasses], expected_references: [] }, 'PATCH')
  const other = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '晚宴', view_angle: 'FRONT', file: await picture('晚宴', 'red'),
  } })
  assert.ok(other.ok(), await other.text())
  const dinner = (await other.json()).data
  const read = async () => (await send(looks)).find(item => item.id === look.id)
  const snapshots = () => Promise.all([role, entities + 'actor/' + actor.id, entities + 'costume/' + coat.source_id,
    entities + 'prop/' + glasses.source_id].map(url => send(url)))
  const before = await snapshots()
  assert.equal(before[3].prop_type, '剧情道具')
  assert.deepEqual(before[0].references, [glasses])
  const usage = () => send(studio + '/files/' + glasses.file_id)
  const original = await usage()
  page.setDefaultTimeout(10000)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const open = async name => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await click('林渡')
    await click('定妆照')
    await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
  }
  const save = async () => {
    await click('保存定妆照')
    await page.getByRole('button', { name: '编辑定妆照' }).waitFor()
  }
  await open('工装')
  await click('编辑定妆照')
  for (const [name, value] of [['套名', '巡夜工装'], ['造型说明', '淋湿的衣领'], ['妆发', '湿发'],
    ['道具与配饰', '眼镜'], ['其他要求', '眉尾有伤']]) {
    await page.getByRole('textbox', { name, exact: true }).fill(value)
  }
  await save()
  await open('巡夜工装')
  const stable = { ...look, name: '巡夜工装', description: '淋湿的衣领', hair_makeup: '湿发',
    props: '眼镜', requirements: '眉尾有伤' }
  assert.deepEqual(await read(), stable)
  assert.deepEqual(await usage(), original)
  await click('编辑定妆照')
  for (const [type, name, ref] of [['参考服装', '大衣', coat], ['参考道具', '圆框眼镜', glasses]]) {
    await click(type)
    await page.getByRole('dialog').last().getByText('项目资源', { exact: true }).click()
    await page.getByLabel('选择参考资源 ' + name, { exact: true }).click()
    await click('正面 #' + ref.source_image_id)
    await click('应用参考')
  }
  await save()
  await open('巡夜工装')
  assert.deepEqual((await read()).references, [coat, glasses])
  assert.equal((await usage()).usage_count, original.usage_count + 1)
  for (const ref of [coat, glasses]) {
    const downloaded = await page.request.get(studio + '/files/' + ref.file_id + '/download')
    assert.deepEqual(await downloaded.body(), bytes.get(ref.file_id))
    await page.locator('img[alt^="参考"][src*="' + ref.file_id + '"]').waitFor()
  }
  await click('编辑定妆照')
  const draft = page.getByRole('textbox', { name: '造型说明', exact: true })
  await draft.fill('未保存的衣领')
  for (const [name, ref] of [['大衣', coat], ['圆框眼镜', glasses]]) {
    const detail = page.getByRole('button', { name: '查看资料 · ' + name, exact: true }).last()
    await detail.click()
    const dialog = page.getByRole('dialog', { name, exact: true })
    await dialog.locator('img[src*="' + ref.file_id + '"]').waitFor()
    if (ref === coat) await primary(side)
    if (ref === coat) await send(entities + 'costume/' + ref.source_id, { name: '新大衣' }, 'PATCH')
    await dialog.getByRole('button', { name: '返回编辑' }).click()
    assert.equal(await draft.inputValue(), '未保存的衣领')
  }
  await page.getByRole('button', { name: '查看资料 · 新大衣' }).waitFor()
  await page.getByRole('button', { name: '查看资料 · 新大衣' }).locator('img[src*="' + side.file_id + '"]').waitFor()
  await page.locator('img[alt^="参考服装"][src*="' + coat.file_id + '"]').click({ force: true })
  await page.locator('.ant-image-preview-img[src*="' + coat.file_id + '"]').waitFor()
  await page.getByText('参考服装 · 正面 #' + coat.source_image_id, { exact: true }).waitFor()
  await page.locator('.ant-image-preview-close').click()
  await primary(coat)
  await send(entities + 'costume/' + coat.source_id, { name: '大衣' }, 'PATCH')
  await draft.fill('淋湿的衣领')
  await click('移除参考：参考道具 #' + glasses.source_image_id)
  await save()
  await open('巡夜工装')
  assert.deepEqual(await usage(), original)
  assert.deepEqual(await read(), { ...stable, references: [coat] })
  assert.deepEqual(await snapshots(), before)
  assert.deepEqual((await send(looks)).find(item => item.id === dinner.id), dinner)
  await click('生成定妆照')
  await click('本次留空')
  await page.getByLabel('本次附加要求').fill('雨夜路灯下')
  await click('预览提示词')
  const prompt = await page.getByLabel('最终提示词').inputValue()
  for (const part of ['淋湿的衣领', '湿发', '眉尾有伤', '雨夜路灯下']) assert.ok(prompt.includes(part), prompt)
  await page.getByRole('button', { name: '取消', exact: true }).last().click()
  await open('巡夜工装')
  assert.deepEqual(await read(), { ...stable, references: [coat] })
  assert.deepEqual(await snapshots(), before)
  await click('编辑定妆照')
  await click('参考道具')
  await page.getByRole('dialog').last().getByText('项目资源', { exact: true }).click()
  await page.getByLabel('选择参考资源 暂借雨伞', { exact: true }).click()
  await click('正面 #' + temporary.source_image_id)
  await click('应用参考')
  const umbrella = page.getByRole('button', { name: '查看资料 · 暂借雨伞' })
  await umbrella.waitFor()
  // 已打开编辑时收回项目权限。旧按钮必须重新核权，不能展开详情。
  const subject = ['default', 'admin']
  await send(controls, { subject, denied_projects: [id] })
  const denied = page.waitForResponse(response => response.url().endsWith('/entities/prop/' + temporary.source_id))
  await umbrella.click()
  assert.ok([403, 404].includes((await denied).status()))
  await page.getByText(/来源已不可用，请重新选择|无权查看资料，请联系管理员/).first().waitFor()
  assert.equal(await umbrella.count(), 0)
  assert.equal(await page.getByRole('dialog', { name: '暂借雨伞' }).count(), 0)
  await send(controls, { subject })
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await umbrella.waitFor()
  const deleted = await page.request.delete(entities + 'prop/' + temporary.source_id)
  assert.ok(deleted.ok(), await deleted.text())
  await umbrella.click()
  await page.getByText('来源已不可用，请重新选择').waitFor()
  assert.equal(await umbrella.count(), 0)
  assert.deepEqual(await read(), { ...stable, references: [coat] })
  console.log(look.id, coat, glasses, prompt)
} finally {
  await cleanup()
}
