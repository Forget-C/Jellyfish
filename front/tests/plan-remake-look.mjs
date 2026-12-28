import assert from 'node:assert/strict'
import { editLook } from './lookConfirmations.mjs'
import { actorPhotos } from './lookActorPhotos.mjs'

export async function checkRemake({ page, api, studio, read, send, device, output, button, first, role, usual, candidate, looks, controls, photo, url, cast, foreign }) {
  const { picture } = actorPhotos(await device(), studio, send)
  const stage = async (color, view_angle) => {
    const file = await picture(color, color)
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return { upload_id: (await response.json()).data, view_angle, actual_actor_id: usual.id }
  }
  const saved = await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [await stage('green', 'FRONT'), await stage('orange', 'LEFT')] })
  const old = await editLook(send, looks + '/' + saved.id, { description: '巡夜工装', costume: '夹克', props: '眼镜', hair_makeup: '短发' })
  const open = () => button(/选用定妆照.*林渡/).first().click()
  await open()
  await page.getByRole('radio', { name: /工装.*正面/ }).check()
  await page.getByLabel('参考用途').fill('旧工装')
  const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target)
  await button('保存到本次出镜').click()
  first.plan = (await (await saving).json()).data
  await cast(first, candidate)
  await open()
  await remakeSelected({ page, api, studio, read, send, output, button, first, role, usual, candidate, looks, controls, photo, url, foreign, old, open })
}

export async function remakeSelected({ page, api, studio, read, send, output, button, first, role, usual, candidate, looks, controls, photo, url, foreign, old, open, defaultActor = usual }) {
  const initialCalls = (await send(controls)).media_calls.length
  page.setDefaultTimeout(8000)
  await button('前往重制').click()
  assert.equal(await page.getByLabel('新套名称').inputValue(), '工装 · ' + candidate.name)
  if (foreign) await checkDerive(send, looks, old, usual, candidate, foreign)
  const list = () => read(looks + '?include_pending=true')
  const preview = async (target, action, refs) => {
    const before = await list()
    await button('移除参考：' + candidate.name).waitFor()
    const render = page.waitForResponse(r => r.url().endsWith('/generation-prompts/assets/draft/render'))
    await button('预览提示词').click()
    const rendered = (await (await render).json()).data
    const prompt = await page.getByLabel('最终提示词').inputValue()
    assert.equal(prompt, rendered.execution_prompt)
    for (const value of ['巡夜工装', '夹克', '眼镜', '图 1：身份参考']) assert.ok(prompt.includes(value), prompt)
    if (refs.length > 1) assert.match(prompt, /图 2 造型参考：仅参考造型/)
    await page.screenshot({ animations: 'disabled', path: output + '/' + action + '.png' })
    const pending = page.waitForResponse(r => r.url().endsWith('/' + target.id + '/tasks'))
    await page.locator('.asset-generation-dialog').getByRole('button', { name: '生成', exact: true }).click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const input = response.request().postDataJSON()
    const { task_id } = (await response.json()).data
    await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
    // 原套已有补图成功提示，按新任务编号等到此次发布完成。
    const resultUrl = api + '/api/v1/film/tasks/' + task_id + '/result'
    const deadline = Date.now() + 30000
    let result = await read(resultUrl)
    while (['queued', 'running'].includes(result.status) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 250))
      result = await read(resultUrl)
    }
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    const fresh = await list()
    const look = fresh.find(row => row.id === target.id)
    console.log(JSON.stringify({ before, fresh, result, input, rendered, plan: first.plan }))
    const basis = result.look_basis
    assert.equal(input.expected_render_id, rendered.render_id)
    assert.equal(input.actual_actor_id, candidate.id)
    assert.equal(basis.action, action)
    assert.equal(basis.look_id, target.id)
    assert.equal(basis.actual_actor.id, candidate.id)
    assert.equal(basis.execution_prompt, prompt)
    assert.deepEqual(basis.references.map(row => [row.file_id, row.role]), refs)
    assert.equal(basis.references[0].source_id, candidate.id)
    assert.equal(result.outputs[0].delivery_status, 'published')
    const image = look.images.find(row => row.file_id === result.outputs[0].file_id)
    assert.equal(image.actual_actor.id, candidate.id)
    assert.equal(look.tasks.find(row => row.task_id === task_id).archived_file_id, image.file_id)
    assert.equal(look.character_id, role)
    assert.equal(look.name, target.name)
    assert.equal(look.images.length, target.images.length + 1)
    for (const row of target.images) assert.deepEqual(look.images.find(item => item.id === row.id), row)
    for (const row of before.filter(item => item.id !== target.id)) assert.deepEqual(fresh.find(item => item.id === row.id), row)
    assert.deepEqual(await read(first.target), first.plan)
    const { media_calls } = await send(controls)
    assert.equal(media_calls.length, initialCalls + (action === 'remake' ? 1 : 2))
    const { body } = media_calls.at(-1)
    assert.equal(body.prompt, prompt)
    assert.equal(body.images.length, refs.length)
    for (const [index, [file]] of refs.entries()) {
      const original = await page.request.get(studio + '/files/' + file + '/download')
      assert.deepEqual(Buffer.from(body.images[index].image_url.split(',')[1], 'base64'), await original.body())
    }
    await page.goto('about:blank')
    await page.goto(url)
    await button(first.plan.name).click()
    const claim = button('接管方案')
    const enabled = page.locator('button[aria-label^="选用定妆照"]:enabled')
    await claim.or(enabled).first().waitFor()
    if (await claim.isVisible()) await claim.click()
    await open()
    await page.locator('figure img[src*="' + image.file_id + '"]').first().evaluate(img => img.decode())
    assert.ok(await page.locator('figure').filter({ has: page.locator('img[src*="' + old.images.find(row => row.view_angle === 'FRONT').file_id + '"]') }).getByRole('radio').isChecked())
  }
  await page.getByLabel('新套名称').fill('新版')
  for (const value of [/巡夜工装/, /夹克/, /眼镜/]) await page.getByRole('checkbox', { name: value }).check()
  await page.screenshot({ animations: 'disabled', path: output + '/derive.png' })
  await button('保存并配置生成').click()
  await button('移除参考：' + candidate.name).waitFor()
  const target = (await list()).find(row => row.name === '新版')
  assert.equal(target.derived_from.look_id, old.id)
  assert.equal(target.derived_from.remake_actor_id, candidate.id)
  assert.deepEqual(target.images, [])
  assert.ok(!target.hair_makeup)
  const identity = [photo.file, 'identity']
  await preview(target, 'remake', [identity])
  await page.setViewportSize({ width: 390, height: 844 })
  await button('前往重制').click()
  await page.getByLabel('新套名称').waitFor()
  await page.screenshot({ animations: 'disabled', path: output + '/remake-narrow.png' })
  await button('在原套试做').click()
  await button('移除参考：' + candidate.name).waitFor()
  await page.getByRole('checkbox', { name: new RegExp(usual.name + '.*仅作造型参考') }).first().check()
  await preview(old, 'trial', [identity, [old.images[0].file_id, 'design']])
  const mixed = page.locator('section.mb-3').filter({ has: page.locator('strong').and(page.getByText('工装', { exact: true })) })
  await mixed.getByText('多人', { exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ animations: 'disabled', path: output + '/mixed.png' })
  assert.equal((await read(studio + '/entities/character/' + role)).default_actor_id, defaultActor.id)
  assert.deepEqual((await read(studio + '/entities/actor/' + candidate.id + '/images')).items.filter(row => row.file_id).map(row => row.file_id), [photo.file])
}

async function checkDerive(send, looks, old, usual, candidate, foreign) {
  const { tasks: _tasks, derived_from: _origin, ...expected_source } = old
  const derive = options => send(looks + '/' + old.id + '/derive', {
    request_id: crypto.randomUUID(), name: '不得保存', images: [], expected_source,
    remake_actor_id: candidate.id, ...options,
  })
  await assert.rejects(derive({}), /409/)
  await assert.rejects(derive({ expected_default_actor_id: null }), /409/)
  await assert.rejects(derive({ expected_default_actor_id: usual.id, remake_actor_id: foreign.id }), /422/)
}
