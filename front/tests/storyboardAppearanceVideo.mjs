import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

export function videoReceipts({ send, controls, runUrl, output, front, side, offset = 0 }) {
  const image = name => 'data:image/png;base64,' + readFileSync(output + '/media/' + name + '.png', 'base64')
  const images = { [front[1]]: image('asset'), [side[1]]: image('costume') }
  assert.notEqual(images[front[1]], images[side[1]])
  const history = new Map()
  const precheck = async (model, expected) => {
    const index = offset + history.size
    const checked = await send(runUrl('/precheck'), { card_id: model.id })
    assert.ok(checked.can_run, JSON.stringify(checked.diagnostics))
    const { subjects, frames, reference_images } = checked.input.video_media
    assert.ok(!frames.first && !frames.last && !frames.keys.length && !reference_images?.length)
    assert.equal((await send(controls)).media_calls.length, index)
    assert.deepEqual(subjects.flatMap(group => group.media.map(item => item.file_id)), expected)
    return checked
  }
  const submit = async (model, expected) => {
    const index = offset + history.size
    const checked = await precheck(model, expected)
    const { subjects } = checked.input.video_media
    const result = await send(runUrl('/runs'), { preview_token: checked.preview_token, request_id: crypto.randomUUID() })
    for (let i = 0; i < 100; i++) {
      const run = (await send(runUrl('/runtime'))).runs.find(row => row.id === result.run_id)
      if (run.lifecycle === 'finished') {
        assert.equal(run.nodes[0].status, 'succeeded', JSON.stringify(run.nodes[0]).slice(-850))
        assert.equal(run.nodes[0].card_id, model.id)
        history.set(result.run_id, run.nodes[0].basis)
        break
      }
      await delay(150)
    }
    assert.ok(history.has(result.run_id), 'video did not finish')
    const { media_calls } = await send(controls)
    assert.equal(media_calls.length, index + 1)
    const { body } = media_calls[index]
    const prompt = model.prompt.segments[0].text
    assert.ok(body.prompt === prompt || body.prompt.startsWith(prompt + '\n'))
    assert.ok(!body.images?.length && !body.reference_images?.length && !body.first_frame && !body.last_frame)
    assert.deepEqual(body.subjects ?? [], subjects.map(({ name, media }) => ({
      name, images: media.map(item => images[item.file_id]),
    })))
  }
  return { precheck, submit, history }
}

export async function verifyAppearanceVideo({ page, send, controls, studio, canvasId, query, output, front, side, offset = 0 }) {
  const button = name => page.getByRole('button', { name, exact: true })
  const canvasUrl = studio + '/generation-canvases/' + canvasId + query
  const canvas = () => send(canvasUrl)
  const { document, revision } = await canvas()
  const shots = document.storyboard.shots.slice(0, 3)
  const objects = document.storyboard.objects.filter(obj => obj.story_name === '林渡')
  const card = (id, doc = document) => doc.cards.find(row => row.id === id)

  assert.equal((await send(controls)).media_calls.length, offset)
  // 三张卡都可使用两种形象，分别验证显式改选、镜头关联和仅由提示词命中。
  const models = shots.map(shot => card(shot.segments[0].model_card_id))
  models.forEach((model, index) => {
    model.prompt.segments = [{ id: crypto.randomUUID(), kind: 'text', text: ['林渡站立', '林渡回头', '林渡-老年举手'][index] }]
    model.input_bindings = []
    shots[index].reference_uses?.filter(use => use.model_card_id === model.id).forEach(use => { use.active = false })
    const order = document.input_order[model.id] ??= {}
    for (const obj of objects) {
      if (document.edges.some(edge => edge.source_card === obj.reference_card_id && edge.target_card === model.id)) continue
      const id = crypto.randomUUID()
      document.edges.push({ id, source_card: obj.reference_card_id, source_port: 'image', target_card: model.id, target_port: 'subject_image' })
      ;(order.subject_image ??= []).push(id)
    }
  })
  models[0].input_bindings.push({ id: crypto.randomUUID(), input_port: 'subject_image', subject_name: '林渡-少年',
    source: { canvas_id: canvasId, card_id: objects.find(o => o.appearance_name === '少年').reference_card_id, port_id: 'image', position: 0 } })
  await send(canvasUrl, { document, expected_revision: revision, request_id: crypto.randomUUID() }, 'PUT')
  await page.reload()
  await button('对象参考').waitFor()
  const runUrl = path => studio + '/generation-canvases/' + canvasId + path + query
  const { submit, history } = videoReceipts({ send, controls, runUrl, output, front, side, offset })
  await submit(models[0], [front[1]])
  await submit(models[1], [front[1]])
  await submit(models[2], [side[1]])
  const saved = await canvas()
  const changed = card(models[1].id, saved.document)
  changed.excluded_subject_card_ids = [models[0].input_bindings[0].source.card_id]
  await send(canvasUrl, { document: saved.document, expected_revision: saved.revision, request_id: crypto.randomUUID() }, 'PUT')
  await page.reload()
  await button('对象参考').waitFor()
  const excluded = await send(runUrl('/precheck'), { card_id: changed.id })
  assert.deepEqual(excluded.input.video_media.subjects, [])
  const commonPrompt = async (omit = []) => {
    const prior = await canvas()
    const model = card(models[2].id, prior.document)
    model.prompt.segments[0].text = '林渡举手'
    model.input_bindings = []
    model.excluded_subject_card_ids = omit.map(obj => obj.reference_card_id)
    await send(canvasUrl, { document: prior.document, expected_revision: prior.revision, request_id: crypto.randomUUID() }, 'PUT')
    await page.reload()
    await button('对象参考').waitFor()
    const reopened = card(model.id, (await canvas()).document)
    assert.equal(reopened.prompt.segments[0].text, '林渡举手')
    return reopened
  }
  const ambiguous = await commonPrompt()
  const blocked = await send(runUrl('/precheck'), { card_id: ambiguous.id })
  assert.equal(blocked.can_run, false, JSON.stringify(blocked.diagnostics))
  assert.ok(!blocked.preview_token)
  await page.locator('[data-card-id="' + ambiguous.id + '"]').press('Enter')
  await button('预检运行').click()
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await preview.getByText(/请.*选择.*林渡.*形象/).first().waitFor()
  await preview.getByRole('button', { name: '返回画布', exact: true }).click()
  assert.equal((await send(controls)).media_calls.length, offset + 3)
  assert.deepEqual(card(ambiguous.id, (await canvas()).document).prompt, ambiguous.prompt)
  const junior = objects.find(obj => obj.appearance_name === '少年')
  const associations = page.getByRole('region', { name: '关联来源', exact: true })
  const details = page.getByRole('region', { name: '素材候选详情', exact: true })
  const choose = async label => {
    await associations.getByRole('button', { name: new RegExp(label) }).click()
    await details.getByRole('button', { name: '添加用途', exact: true }).click()
    await page.getByRole('option', { name: '主体图片', exact: true }).click()
    await details.getByRole('combobox', { name: '主体分组', exact: true }).fill(label)
    await details.getByRole('button', { name: '采用为主体参考', exact: true }).click()
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    await page.reload()
    await button('对象参考').waitFor()
    const reopened = card(ambiguous.id, (await canvas()).document)
    assert.deepEqual(reopened.prompt, ambiguous.prompt)
    return reopened
  }
  await submit(await choose('林渡-少年'), [front[1]])
  await page.locator('[data-card-id="' + ambiguous.id + '"]').press('Enter')
  await submit(await choose('林渡-老年'), [front[1], side[1]])
  await submit(await commonPrompt([junior]), [side[1]])
  const { runs } = await send(runUrl('/runtime'))
  for (const [id, basis] of history) assert.deepEqual(runs.find(run => run.id === id).nodes[0].basis, basis)
}
