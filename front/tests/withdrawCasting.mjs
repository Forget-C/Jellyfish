import { tmpdir } from 'node:os'
import { selectImage } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { runCasting } from './produceCasting.mjs'

// 通过键盘逐层展开详情，避免正式输出出现后管理区滚出可点击范围。
async function openCastingCard(page, id) {
  await page.locator(`[data-card-id="${id}"]`).press('Enter')
  const detail = page.locator('.wb-details:visible')
  for (const summary of [detail.getByLabel('管理候选与采用', { exact: true }),
    detail.locator('summary').filter({ hasText: '运行状态与正式输出' })]) {
    await summary.waitFor()
    if (await summary.locator('..').getAttribute('open') === null) await summary.press('Enter')
  }
  return detail
}

export async function withdrawCasting(context) {
  const { imported, page, read, send, studio, controls, api, canvasUrl, target, cv, rec,
    callsBefore, tasksBefore, young, actor, choices, button, save, open, prepare, list } = context
  await page.setViewportSize({ width: 1920, height: 1200 })
  const endpoint = path => canvasUrl.replace('?', path + '?')
  const plan = await read(target)
  assert.equal(callsBefore.analysis_calls.length, 1)
  assert.equal(callsBefore.media_calls.length, imported ? 0 : 1)
  assert.equal(rec.canvas_revision, cv.revision)
  assert.equal(rec.plan_id, plan.id)
  assert.equal(rec.revision, plan.revision)
  const [{ shot_id, position }] = plan.still_positions
  const entry = rec.added.find(row => row.shot_id === shot_id)
  const document = structuredClone(cv.document)
  const shot = document.cards.find(c => c.id === entry.card_id)
  const model = document.cards.find(c => c.id === shot.productions[0].model_card_id)
  assert.deepEqual(model.input_bindings, [])
  assert.equal(shot.productions[0].position_id, position.position_id)
  const text = imported ? '青年林渡门左递表，遮脸不揭示身份' : '青年林渡门左递表'
  if (imported) {
    assert.ok(JSON.stringify(document.fixed_source.shot_basis[shot.id]).includes(text))
    context.buffers.set(imported.copy.id, imported.buffer)
  }
  model.model_id = 'story-image-model'
  model.prompt.segments.push({ id: crypto.randomUUID(), kind: 'text', text })
  const unique = !imported && await prepare('青衣', ['tan', 'teal'], 'UNKNOWN', young.character_id, true)
  const ambiguous = !imported && await prepare('青衣', ['indigo', 'olive', 'aqua'], 'UNKNOWN', young.character_id, true)
  const order = []
  for (const member of imported ? [imported.copy, ...choices] : [...choices, unique]) {
    const image = { id: crypto.randomUUID(), type: 'content.image', file_id: member.file_id }
    document.cards.push(image)
    const edge = { id: crypto.randomUUID(), source_card: image.id, source_port: 'image', target_card: model.id, target_port: 'image' }
    document.edges.push(edge)
    order.push(edge.id)
    if (member === (imported?.copy ?? choices[0])) model.input_bindings.push({ id: crypto.randomUUID(), input_port: 'image', prompt_owned: false,
      source: { canvas_id: cv.id, card_id: image.id, port_id: 'image', position: 0 } })
  }
  document.input_order[model.id] = { image: order }
  await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: cv.revision, document }, 'PUT')
  let previous = [], media = callsBefore.media_calls, tasks = tasksBefore
  async function chooseLook(input, id) {
    await input.press('ArrowDown')
    const option = page.getByRole('option').filter({ hasText: id })
    await option.waitFor({ timeout: 4000 })
    const active = page.locator('.ant-select-item-option-active:visible')
    const count = await page.getByRole('option').count()
    for (let i = 0; i < count && !(await active.textContent({ timeout: 3000 })).includes(id); i++)
      await input.press('ArrowDown')
    assert.ok((await active.textContent()).includes(id))
    await input.press('Enter')
  }
  async function take(name, member) {
    await page.goto(list)
    await page.getByRole('link', { name: '打开画布', exact: true }).click()
    await page.waitForURL('**/canvases/' + cv.id)
    const detail = await openCastingCard(page, model.id)
    if (name === '取消采用') {
      await detail.getByRole('button', { name: /^取消采用/ }).first().press('Enter')
      await closeCanvasDetails(page)
      await button('保存画布').click()
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    } else if (name) {
      await detail.getByText('按出镜位置选图', { exact: true }).press('Enter')
      const group = detail.getByRole('group', { name: imported && name === '采用本镜指定' ? /青年林渡.*门左.*young$/ : /青年林渡.*门左.*递表/ })
      if (['采用主图', '采用视角默认图', '采用唯一形象'].includes(name)) {
        const check = group.getByRole('button', { name: '核对默认参考', disabled: false })
        if (name === '采用主图') {
          const path = url => url.pathname.endsWith('/' + young.character_id + '/looks')
          await page.route(path, route => route.abort(), { times: 1 })
          await check.press('Enter')
          await group.getByText('暂时无法读取定妆照，请重试').waitFor({ timeout: 4000 })
          await page.route(path, async route => {
            await send(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
            const denied = await route.fetch()
            await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
            assert.equal(denied.status(), 403)
            await route.fulfill({ response: denied })
          }, { times: 1 })
          await check.press('Enter')
          await group.getByText('无权读取定妆照').waitFor({ timeout: 4000 })
        }
        await check.press('Enter')
        const look = group.getByRole('combobox', { name: '选择定妆套别' })
        await look.waitFor()
        assert.equal(await group.getByRole('button', { name }).count(), 0)
        if (name === '采用唯一形象') {
          await chooseLook(look, ambiguous.look_id)
          await group.getByText('多张形象符合，请明确指定图片').waitFor({ timeout: 4000 })
          assert.equal(await group.getByRole('button', { name }).count(), 0)
        }
        await chooseLook(look, member.look_id)
      }
      const select = group.getByRole('button', { name, exact: true, disabled: false })
      await select.waitFor()
      assert.ok(await select.isEnabled())
      if (name === '采用视角默认图') {
        await select.scrollIntoViewIfNeeded()
        await page.screenshot({ path: tmpdir() + '/reference-desktop.png' })
      }
      await select.press('Enter')
      await closeCanvasDetails(page)
      await button('保存画布').click()
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    }
    const ready = await read(canvasUrl)
    const basis = ready.document.fixed_source.shot_basis[shot.id]
    const row = basis.appearances.find(a => a.participant_id === 'young')
    assert.equal(row.casting.actor_id, actor.id)
    console.log('范围', name, ready.revision, JSON.stringify(row), JSON.stringify(basis.shot.staging.players[0]))
    if (!member && !imported) {
      assert.equal(row.casting.omitted, true)
      assert.equal(row.reference_file_id, null)
      const allowText = supported => send(api + '/api/v1/llm/models/story-image-model', {
        capability_profile: { image_modes: { text_to_image: { supported } } },
      }, 'PATCH')
      await allowText(false)
      const blocked = await read(endpoint('/precheck'), { card_id: model.id })
      console.log('必需图', JSON.stringify(blocked.diagnostics))
      assert.equal(blocked.can_run, false)
      assert.match(JSON.stringify(blocked.diagnostics), /不支持文生图/)
      assert.deepEqual(blocked.input.media, [])
      await allowText(true)
    }
    const result = await runCasting(context, { openWithKeyboard: openCastingCard, model, shot, position, ready,
      members: member ? [member] : [], prompt: text, media, previous, beforeRun: async () => {
        assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks)
      } })
    previous = result.runs
    media = result.media
    tasks = await read(api + '/api/v1/film/tasks')
  }
  async function update(action) {
    await page.goto(list)
    await button('拍摄设计').click()
    await button('接管方案').or(page.locator('button[aria-label^="选用定妆照"]:enabled')).first().waitFor()
    if (await button('接管方案').isVisible()) await button('接管方案').click()
    if (action.startsWith('解除片段') || action.startsWith('解除本镜')) {
      await page.getByRole('region', { name: '文字分镜' }).getByRole('article').first().getByRole('button', { name: '编辑镜头', exact: true }).click()
      await button(action).click()
      await save('保存镜头')
    } else {
      await open('青年林渡')
      if (action === '本次不用定妆照') {
        await save('解除引用')
        await open('青年林渡')
      }
      await save(action)
    }
    await button('查看设计差异').click()
    await page.getByRole('checkbox', { name: '一起采用配套声画' }).check()
    const applied = page.waitForResponse(r => r.url().includes('/apply-design?'))
    await button('更新画布').click()
    const response = await applied
    assert.ok(response.ok(), await response.text())
    console.log('更新', action, await response.text())
    await button('返回画布列表').click()
    await button('拍摄设计').waitFor()
  }
  if (imported) {
    const { copy, original, project } = imported
    const deny = denied_projects => send(controls, { subject: ['default', 'member'], denied_projects })
    const download = item => page.request.get(studio + '/files/' + item.file_id + '/download')
    const reject = async item => {
      const res = await download(item)
      console.log('禁止读取', item.file_id, res.status())
      assert.ok([403, 404].includes(res.status()))
    }
    assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasksBefore)
    await deny([project.id])
    // 普通成员看不到管理员的准备任务，切换主体后单独记录制作基线。
    tasks = await read(api + '/api/v1/film/tasks')
    assert.deepEqual(tasks.items, [])
    await reject(original)
    assert.deepEqual(await (await download(copy)).body(), imported.buffer)
    await take(null, copy)
    const pinned = choices[3]
    assert.equal(document.fixed_source.shot_basis[shot.id].shot.staging.players[0].spans[0].reference.file_id, pinned.file_id)
    await take('采用片段指定', pinned)
    const url = studio + '/entities/character/' + young.character_id + '/looks/' + young.look_id
    await selectImage(send, url, young.id, 'primary')
    assert.equal((await read(url.slice(0, url.lastIndexOf('/')))).find(look => look.id === young.look_id)
      .images.find(image => image.is_primary).file_id, young.file_id)
    await take(null, pinned)
    const before = await read(endpoint('/precheck'), { card_id: model.id })
    assert.ok(before.can_run)
    const stale = async statuses => {
      const response = await page.request.post(endpoint('/runs'), { data: {
        request_id: crypto.randomUUID(), preview_token: before.preview_token,
      } })
      console.log('拒绝旧预检', response.status(), await response.text())
      assert.ok(statuses.includes(response.status()))
    }
    await deny(['canvas-project'])
    await reject(pinned)
    await stale([403, 404])
    const blocked = await page.request.post(endpoint('/precheck'), { data: { card_id: model.id } })
    assert.ok([403, 404].includes(blocked.status()))
    await deny([])
    const missing = item => send(controls, { unavailable_media_key: item ? 'files/' + item.file_id + '.png' : null })
    const verifyBlocked = async code => {
      const detail = await openCastingCard(page, model.id)
      const response = page.waitForResponse(r => r.url().includes('/precheck?'))
      await detail.getByRole('button', { name: '预检运行' }).press('Enter')
      const pre = (await (await response).json()).data
      console.log('缺图', JSON.stringify(pre.diagnostics))
      assert.equal(pre.can_run, false)
      assert.ok(!pre.preview_token)
      const issue = pre.diagnostics.find(d => d.code === code)
      assert.ok(issue)
      await page.getByRole('dialog', { name: '运行预检' }).getByText(issue.message, { exact: false }).first().waitFor()
      await page.reload()
    }
    await send(controls, { offline_media_key: 'files/' + pinned.file_id + '.png' })
    await page.reload()
    await verifyBlocked('REFERENCE_STORAGE_UNAVAILABLE')
    await send(controls, { offline_media_key: null })
    await take(null, pinned)
    await missing(pinned)
    await stale([400, 409, 422])
    await page.reload()
    await verifyBlocked('OUTPUT_MISSING')
    await take('采用本镜指定', choices[2])
    await missing(choices[2])
    await take('取消采用', null)
    await missing(null)
    const after = await read(controls)
    assert.deepEqual(after.media_calls, media)
    for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_posts'])
      assert.deepEqual(after[key], callsBefore[key])
    return
  }
  await take(null, choices[0])
  await take('采用片段指定', choices[3])
  await update('解除片段指定')
  await take('采用本镜指定', choices[2])
  await update('解除本镜指定')
  await take('采用本场选图', young)
  await update('本次不用定妆照')
  await take('明确不用图片', null)
  await update('解除不用决定')
  const url = studio + '/entities/character/' + young.character_id + '/looks/' + young.look_id
  await selectImage(send, url, choices[2].id, 'view-default')
  await take('采用主图', choices[0])
  await prepare('青衣', ['cyan', 'pink'], 'FRONT', young.character_id)
  await take('采用视角默认图', choices[2])
  await take('采用唯一形象', unique)
  assert.equal(media.length, callsBefore.media_calls.length + 8)
  for (const width of [1440, 390]) for (const theme of ['dark', 'mist', 'solid']) {
    await page.setViewportSize({ width, height: 844 })
    await page.evaluate(value => localStorage.setItem('jellyfish_canvas_appearance', value), theme)
    await page.reload()
    const detail = await openCastingCard(page, model.id)
    await detail.getByText('按出镜位置选图', { exact: true }).press('Enter')
    const defaults = detail.getByRole('group', { name: /青年林渡.*门左.*递表/ }).getByRole('button', { name: '核对默认参考', disabled: false })
    await defaults.press('Enter')
    const selector = detail.getByRole('combobox', { name: '选择定妆套别' })
    await chooseLook(selector, young.look_id)
    assert.equal(await selector.evaluate(el => getComputedStyle(el).colorScheme), theme === 'dark' ? 'dark' : 'light')
    const primary = detail.getByRole('button', { name: '采用主图', exact: true })
    await primary.scrollIntoViewIfNeeded({ timeout: 5000 })
    const box = await primary.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= width)
    await page.screenshot({ path: tmpdir() + '/reference-' + width + '-' + theme + '.png' })
    console.log('定妆套别键盘选择', width, theme)
  }
  const after = await read(controls)
  assert.deepEqual(after.media_calls, media)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_posts'])
    assert.deepEqual(after[key], callsBefore[key])
}
