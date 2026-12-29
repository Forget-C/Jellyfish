import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const fixture = join(await browserOutput('s10a-review-groups-'), 'clip.mp4')
const joint = process.argv.includes('--joint-history')
let historyRead
let turns = 0
const assistant = joint && await startAssistant(async (_, turn) => {
  turns++
  const read = turn.find(row => row.role === 'tool')
  if (!read) return { role: 'assistant', tool_calls: [{ id: 'history', type: 'function', index: 0,
    function: { name: 'read_canvas', arguments: JSON.stringify({ view: 'detail', card_type: 'review.check', include_history: true }) } }] }
  historyRead = JSON.parse(read.content)
  return { role: 'assistant', content: '已读取检查记录' }
})
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-check-groups-', port: 19379, apiPort: 18379,
  env: { ...(joint && { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url, CANVAS_JOINT_HISTORY: '1' }), CANVAS_DIRECT_CHECK: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
const page = await device()
const controls = api + '/test/runtime-controls'
const { send } = storyboardRequests(page, controls)
try {
  const query = '?project_id=canvas-project'
  await send(studio + '/chapters', { id: 'retained', project_id: 'canvas-project', title: '夜雨', index: 1, raw_text: '三声敲击' })
  const { id, document } = await send(studio + '/chapters/retained/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const order = ['turn', 'knock']
  const position = position_id => ({ position_id, purpose: 'segment' })
  const videos = [...order, 'alt']
  const reference = (card_id, port_id, position = 0) => ({ kind: 'reference', id: card_id, source: { canvas_id: id, card_id, port_id, position } })
  const text = text => ({ kind: 'text', id: 'words', text })
  const compare = '对照伞面颜色'
  const transfer = '眼镜从左侧递给右侧人物'
  const action = '第三声敲击后才转身'
  document.cards.push(
    { id: 'shot', type: 'direction.shot', production_positions: order.map(position),
      alternatives: [{ alternative_id: 'another', replaces: 'whole', production_positions: [position('alt')] }],
      productions: ['alt', 'knock', 'turn'].map(model_card_id => ({ role: 'segment', model_card_id, position_id: model_card_id })) },
    ...videos.map(id => ({ id, type: 'model.video', model_id: 'story-video-model', config: { seconds: 5, resolution: '720p', ratio: '16:9' },
      prompt: { segments: [text(id)] } })),
    { id: 'sun', type: 'model.image', model_id: 'story-image-model', prompt: { segments: [text('晴空')] },
      config: { count: 3, target_ratio: '16:9', resolution_profile: 'standard' } },
    { id: 'note', type: 'content.text', text: '青色伞面' },
    { id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'], acceptance_requirements: [
      { id: 'light', content: '确认光线' },
      { id: 'compare', content: compare, stage: 'post', document: { segments: [reference('sun', 'image', 1), reference('note', 'text'), text(compare)] } },
      { id: 'pattern', content: '核对格纹', stage: 'post', document: { segments: [reference('sun', 'image', 1), reference('note', 'text'), text('核对格纹')] } },
      { id: 'action', content: action, stage: 'post', document: { segments: [reference('knock', 'video'), reference('turn', 'video'), text(action)] } },
      { id: 'transfer', content: transfer, stage: 'post', document: { segments: [reference('knock', 'video'), reference('turn', 'video'), text(transfer)] } },
    ] })
  document.edges = ['sun', 'note', ...videos].map(source_card => ({ id: 'edge-' + source_card, source_card, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }))
  document.input_order = { check: { check_basis: document.edges.map(row => row.id) } }
  document.display_titles = { 'card:note': '手写', 'card:sun': '日光' }
  await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  const wait = async read => {
    for (let n = 0; n < 100; n++) {
      const result = await read()
      if (result) return result
      await page.waitForTimeout(150)
    }
    assert.fail('未收到正式结果')
  }
  const versions = {}
  for (const [card_id, color] of [['sun'], ['knock', 'red'], ['turn', 'blue'], ['alt', 'green']]) {
    if (color) {
      const x = card_id === 'turn' ? 104 : 24
      const actors = [40, 120].flatMap(center => [
        'drawbox=x=' + (center - 8) + ':y=12:w=16:h=16:c=black:t=fill',
        'drawbox=x=' + (center - 12) + ':y=28:w=24:h=56:c=black:t=fill',
      ])
      const glasses = [x, x + 20].map(left => 'drawbox=x=' + left + ':y=40:w=12:h=10:c=white:t=3')
      glasses.push('drawbox=x=' + (x + 12) + ':y=44:w=8:h=2:c=white:t=fill')
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=' + color + ':s=160x90:r=10:d=3',
        '-f', 'lavfi', '-i', 'sine=frequency=600:duration=3', '-af', "volume='if(lt(mod(t,1),0.1),1,0)':eval=frame",
        '-vf', [...actors, ...glasses].join(','), '-c:v', 'libx264', '-c:a', 'aac', fixture])
      assert.match(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', fixture], { encoding: 'utf8' }), /audio/)
    }
    const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
    versions[card_id] = run_id
    const run = await wait(async () => (await send(endpoint('/runtime'))).runs.find(row => row.id === run_id && row.lifecycle === 'finished'))
    assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
  }
  const choices = await send(endpoint('/checks/check/joint'))
  assert.deepEqual(choices.segment_order, order)
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await openCanvasCard(page, 'check')
  const post = page.getByRole('tab', { name: '产物验收' })
  await post.click()
  await page.getByRole('switch', { name: '多选材料' }).click()
  const plan = page.locator('.generation-check-editor:visible')
  const check = name => plan.getByRole('checkbox', { name })
  const submit = plan.getByRole('button', { name: '确认逐份验收' })
  await check(/日光.*位置 2/).check()
  await check(/手写/).check()
  await check(compare).check()
  await check(action).check()
  assert.ok(await submit.isDisabled())
  await plan.getByRole('button', { name: '本次取消该要求' }).click()
  assert.equal(await check(action).isChecked(), false)
  await plan.getByText('已选 2 份 · 预计调用 3 次').waitFor()
  assert.match(await plan.innerText(), /费用未知/)
  await check(action).check()
  await plan.getByRole('button', { name: '补齐所需材料' }).click()
  assert.ok(await check(transfer).isChecked())
  await plan.getByText('已选 4 份 · 预计调用 4 次').waitFor()
  assert.deepEqual((await send(controls)).check_calls, [])
  const accepted = page.waitForResponse(r => r.url().includes('/batch/runs') && r.request().method() === 'POST')
  await submit.click()
  const response = await accepted
  assert.equal(response.request().postDataJSON().expected_calls, 4)
  assert.equal((await response.json()).data.length, 4)
  const reports = () => send(endpoint('/checks/check/reports'))
  const complete = async count => wait(async () => {
    const rows = await reports()
    if (rows.some(row => row.executions.some(item => item.status === 'failed'))) assert.fail(JSON.stringify(rows.map(row => row.executions)))
    return rows.length === count && rows.every(row => row.results.length) && rows
  })
  const batch = await complete(4)
  assert.equal(batch.find(row => row.content)?.results[0].submitted_excerpt, '青色伞面')
  assert.equal(batch.find(row => row.product)?.product.position, 1)
  const grouped = batch.filter(row => row.materials?.length)
  assert.equal(grouped.length, 2)
  for (const row of grouped) {
    if (row.materials[0].modality === 'video') {
      const sound = row.results.find(result => result.item_id === row.items.find(item => item.standard.content === action).id)
      assert.equal(sound.outcome, 'indeterminate')
      assert.match(sound.message, /音轨/)
      const visible = row.results.find(result => result !== sound)
      assert.match(visible.boundary, /所有权.*内心/)
      assert.deepEqual(visible.observed_media.map(item => item.description), ['左侧人物前有眼镜', '右侧人物前有眼镜'])
    } else assert.equal(row.results[0].outcome, 'risk')
    assert.equal(row.results[0].observed_media.length + (row.results[0].text_evidence?.length || 0), 2)
  }
  await page.reload()
  await openCanvasCard(page, 'check')
  await post.click()
  await page.getByRole('combobox', { name: '验收方式' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('衔接检查', { exact: true }).click()
  await page.getByRole('button', { name: '按制作片段预填' }).click()
  const clips = page.getByRole('list', { name: '接缝顺序' }).getByRole('listitem')
  assert.equal(await clips.count(), 2)
  assert.ok((await clips.first().innerText()).includes(versions.turn.slice(0, 8)))
  await clips.last().getByRole('button', { name: '上移' }).click()
  await page.getByRole('button', { name: '核对衔接检查' }).click()
  await page.getByText(/预计调用 1 次/).first().waitFor()
  assert.equal((await send(controls)).check_calls.length, 4)
  await page.getByRole('button', { name: '确认衔接检查' }).click()
  const all = await complete(5)
  const seam = all.find(row => row.joint_products?.length)
  assert.deepEqual(seam.joint_products.map(row => row.run_id), [versions.knock, versions.turn])
  assert.deepEqual(seam.results[0].observed_media.map(item => item.description), ['红色片尾', '蓝色片头'])
  assert.match(seam.results[0].boundary, /音轨未核验/)
  const calls = (await send(controls)).check_calls
  assert.equal(calls.length, 5)
  const singles = calls.filter(row => !row.materials && !row.left)
  assert.equal(singles.length, 2)
  assert.deepEqual(singles.find(row => row.pixels)?.pixels, [[0, 128, 128]])
  assert.equal(singles.find(row => row.output_text)?.output_text, '青色伞面')
  for (const row of singles) assert.match(JSON.stringify(row.requirements), /确认光线/)
  const pair = calls.find(row => row.materials?.some(item => item.modality === 'text'))
  assert.deepEqual(pair.pixels, [[0, 128, 128]])
  assert.equal(pair.materials[1].text, '青色伞面')
  assert.deepEqual(pair.requirements.map(item => item.original_text), [compare, '核对格纹'])
  const sequence = calls.find(row => row.materials?.[0].modality === 'video')
  assert.deepEqual(sequence.requirements.map(row => row.original_text), [action, transfer])
  assert.deepEqual(sequence.audio, [false, false])
  for (const row of [sequence, calls[4]]) {
    assert.equal(row.pixels.length, 2)
    assert.ok(row.pixels[0][0] > 240 && row.pixels[1][2] > 240)
  }
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '检查记录' }).click()
  await page.getByText('接缝待核对', { exact: true }).waitFor()
  await page.getByRole('combobox', { name: '选择检查报告' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/多材料验收.*@视频/).click()
  const history = page.getByRole('region', { name: '检查报告', exact: true })
  await history.getByText(/未提交音轨，无法判断/).first().waitFor()
  const observation = history.getByRole('list', { name: '本轮观察素材' }).filter({ hasText: '左侧人物前有眼镜' }).first()
  const preserved = grouped.find(row => row.materials[0].modality === 'video')
  for (const material of preserved.materials) assert.ok((await observation.innerText()).includes(material.file_id))
  assert.match(await observation.innerText(), /0–1000 毫秒/)
  const reopened = await reports()
  for (const row of all) assert.deepEqual(reopened.find(report => report.id === row.id).results, row.results)
  if (joint) {
    await page.reload()
    await page.getByRole('button', { name: '打开画布助手', exact: true }).click()
    await page.getByRole('textbox', { name: '给画布助手发消息' }).fill('查回当前画布验收卡的衔接检查要求、版本和证据')
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('已读取检查记录', { exact: true }).waitFor()
    assert.equal(turns, 2)
    const review = historyRead.cards.find(row => row.id === 'check')
    const entry = review.recent_reports.find(row => row.report_id === seam.id)
    assert.deepEqual(entry.joint_products.map(row => row.run_id), [versions.knock, versions.turn])
    assert.equal(entry.requirements[0], seam.items[0].requirement)
    assert.deepEqual(entry.results[0].observed_media, seam.results[0].observed_media)
  }
  await page.goto('about:blank')
  const switchPlan = async (replaces, expected) => {
    const draft = await send(endpoint(''))
    const shot = draft.document.cards.find(card => card.id === 'shot')
    Object.assign(shot.alternatives[0], { replaces, is_official: true })
    await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: draft.revision, document: draft.document }, 'PUT')
    assert.deepEqual((await send(endpoint('/checks/check/joint'))).segment_order, expected)
  }
  await switchPlan('whole', [])
  await switchPlan(['turn'], ['alt', 'knock'])
  assert.equal((await send(controls)).check_calls.length, 5)
  const current = await send(endpoint(''))
  current.document.cards.find(row => row.id === 'note').text = '金色格纹'
  const requirements = current.document.cards.find(row => row.id === 'check').acceptance_requirements
  for (const row of requirements.filter(item => ['compare', 'pattern'].includes(item.id))) {
    row.document.segments = [reference('note', 'text'), reference('sun', 'image', 2), text(row.content)]
  }
  await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await openCanvasCard(page, 'check')
  await post.click()
  await page.getByRole('switch', { name: '多选材料' }).click()
  await check(compare).check()
  await plan.locator('section').filter({ has: page.getByRole('checkbox', { name: compare }) }).last().getByRole('combobox', { name: '选择验收要求' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/核对格纹/).click()
  await plan.getByRole('button', { name: '补齐所需材料' }).click()
  await plan.getByText('已选 2 份 · 预计调用 1 次').waitFor()
  assert.equal((await send(controls)).check_calls.length, 5)
  const admission = page.waitForResponse(r => r.url().includes('/batch/runs') && r.request().method() === 'POST')
  await submit.click()
  const receipt = await admission
  const body = receipt.request().postDataJSON()
  assert.equal(body.expected_calls, 1)
  assert.equal(body.keys.length, 1)
  assert.ok(body.item_ids[body.keys[0]])
  const [fresh] = (await receipt.json()).data
  const updated = await complete(6)
  const latest = updated.find(row => row.id === fresh.id)
  assert.equal(latest.scope, 'item')
  assert.equal(latest.results.length, 1)
  assert.equal(latest.results[0].item_id, body.item_ids[body.keys[0]])
  assert.deepEqual(latest.materials.map(row => row.source.card_id), ['note', 'sun'])
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '检查记录' }).click()
  const final = await reports()
  for (const row of [...all, latest]) assert.deepEqual(final.find(item => item.id === row.id).results, row.results)
  const sent = (await send(controls)).check_calls
  assert.equal(sent.length, 6)
  assert.deepEqual(sent[5].requirements.map(row => row.original_text), ['核对格纹'])
  assert.deepEqual(sent[5].materials.map(row => row.modality), ['text', 'image'])
  assert.equal(sent[5].materials[0].text, '金色格纹')
  assert.deepEqual(sent[5].pixels, [[255, 215, 0]])
  if (joint) {
    const ranges = [{ start_ms: 2000, end_ms: 3000 }, { start_ms: 0, end_ms: 1000 }]
    assert.deepEqual(seam.results[0].observed_media.map(row => row.evidence_range), ranges)
    const reversed = [...seam.joint_products].reverse()
    const products = reversed.map(({ run_id, node_id, position }) => ({ run_id, node_id, position }))
    const path = suffix => endpoint('/checks/check/joint/' + suffix)
    for (const [index, missing] of [null, '前段末尾', '后段开头'].entries()) {
      const preview = await send(path('preview'), { products })
      assert.equal(preview.estimated_calls, 1)
      const receipt = await send(path('runs'), { products, request_id: crypto.randomUUID(),
        basis_hash: preview.basis_hash, expected_calls: 1 })
      const rows = await complete(7 + index)
      assert.deepEqual(rows.find(row => row.id === seam.id), seam)
      const report = rows.find(row => row.id === receipt.id)
      assert.deepEqual(report.joint_products, reversed)
      const [result] = report.results
      const received = (await send(controls)).check_calls
      assert.equal(received.length, 7 + index)
      const { pixels } = received.at(-1)
      assert.equal(pixels.length, 2)
      assert.ok(pixels[0][2] > 240 && pixels[1][0] > 240)
      if (missing) {
        assert.equal(result.outcome, 'indeterminate')
        assert.ok(result.message.includes(missing))
        assert.deepEqual(result.observed_media.map(row => row.file_id), [reversed[index === 1 ? 1 : 0].file_id])
      } else {
        assert.deepEqual(result.observed_media.map(row => row.description), ['蓝色片尾', '红色片头'])
        assert.deepEqual(result.observed_media.map(row => row.evidence_range), ranges)
      }
      console.log('joint', report.id, pixels, result.message)
    }
  }
  console.log('PASS', id)
} catch (error) {
  console.log(JSON.stringify((await send(controls)).check_calls).slice(-2000))
  console.log((await page.locator('body').innerText()).slice(-1200))
  throw error
} finally {
  if (assistant) assistant.close()
  await cleanup()
}
