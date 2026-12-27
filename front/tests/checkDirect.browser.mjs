import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const fixture = join(await browserOutput('s10a-ready-clip-'), 'clip.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=8',
  '-c:v', 'libx264', '-y', fixture])
const repair = process.argv.includes('--repair')
const requests = []
const assistant = repair && await startAssistant(async (messages, turn) => {
  requests.push(JSON.stringify(messages))
  const tools = turn.filter(m => m.role === 'tool')
  if (tools.length >= 3) return { role: 'assistant', content: '已准备雨夜初稿' }
  const name = ['read_canvas', 'load_canvas_skill', 'preview_canvas_changes'][tools.length]
  const args = tools.length === 1 ? { skill_id: 'image-generation' } : tools.length === 2 ? { groups: [{ title: '雨夜改稿', changes: [{
    kind: 'edit_field', change: { card_id: 'sun', target: { kind: 'model_prompt_segment', segment_id: 'day', basis_ids: [] }, text: '雨夜的街道' },
  }] }] } : {}
  return { role: 'assistant', tool_calls: [{ id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } }] }
})
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-check-direct-', port: repair ? 19383 : 19378, apiPort: repair ? 18383 : 18378, env: { ...(repair && { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url }), CANVAS_DIRECT_CHECK: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
const page = await device()
const controls = api + '/test/runtime-controls'
const { send } = storyboardRequests(page, controls)
try {
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const edges = ['sun', 'note'].map(source_card => ({ id: 'edge-' + source_card, source_card,
    source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }))
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document: { ...document, edges,
    input_order: { check: { check_basis: edges.map(row => row.id) } },
    cards: [...document.cards, { id: 'sun', type: 'model.image', model_id: 'story-image-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
      config: { count: 3, target_ratio: '16:9', resolution_profile: 'standard' } },
    { id: 'door', type: 'direction.shot', name: '开门',
      production_positions: [{ position_id: 'first', purpose: 'start_frame' }],
      productions: [{ model_card_id: 'sun', position_id: 'first', role: 'start_frame' }] },
    { id: 'note', type: 'content.text', text: '左手持伞' },
    { id: 'other', type: 'content.text', text: '严禁发送' },
    { id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'], acceptance_requirements: [{ id: 'light', content: '确认光线' },
      ...(repair ? [{ id: 'detail', content: '核对伞面花纹', stage: 'post' }] : []),
      { id: 'sound', content: '听到雨声', stage: 'post' }] }],
    display_titles: { 'card:sun': '日光', 'card:note': '手写' } } }, 'PUT')
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id: 'sun' })
  assert.ok(preview_token, JSON.stringify(diagnostics))
  await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
  let result
  for (let i = 0; i < 100; i++) {
    result = (await send(endpoint('/runtime'))).runs[0]?.nodes[0]
    if (['succeeded', 'failed', 'blocked'].includes(result?.status)) break
    await page.waitForTimeout(150)
  }
  assert.equal(result?.status, 'succeeded', result?.error_message)
  const draft = await send(path)
  const edited = draft.document.cards.find(card => card.id === 'sun')
  edited.prompt.segments[0].text = '雨夜'
  edited.config.count = 1
  await send(path, { request_id: crypto.randomUUID(), expected_revision: draft.revision, document: draft.document }, 'PUT')
  await page.goto(origin + '/canvases')
  await page.getByRole('button', { name: /新建画布/ }).waitFor()
  const url = origin + '/projects/canvas-project/chapters/retained/canvases/' + id
  await page.goto(url)
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByText('请选择本次验收目标', { exact: true }).first().waitFor({ timeout: 3000 })
  const choose = async name => {
    await page.getByRole('combobox', { name: /生成目标|验收目标/ }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(name, { exact: true }).click()
  }
  assert.deepEqual((await send(controls)).check_calls, [])
  await page.getByRole('combobox', { name: '验收方式' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('衔接检查', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await choose('手写')
  await page.getByText('左手持伞', { exact: true }).first().waitFor()
  const admissions = []
  const run = async (name, scope = page) => {
    const response = page.waitForResponse(r => r.url().includes('/checks/') && r.request().method() === 'POST')
    await scope.getByRole('button', { name, exact: true }).click()
    const accepted = await response
    const body = accepted.request().postDataJSON()
    assert.equal(body.expected_calls, 1)
    assert.equal(body.check_model_id, 'view')
    admissions.push({ url: accepted.url(), body })
    const receipt = await accepted.json()
    assert.ok(receipt.data, JSON.stringify(receipt))
    for (let i = 0; i < 60; i++) {
      const report = (await send(endpoint('/checks/check/reports'))).find(row => row.id === receipt.data.id)
      if (report?.results?.length) return report
      if (report?.executions?.some(row => row.status === 'failed')) assert.fail(JSON.stringify(report.executions))
      await page.waitForTimeout(150)
    }
    assert.fail(JSON.stringify(await send(endpoint('/checks/check/reports'))).slice(-1500))
  }
  const report = await run('验收内容')
  assert.equal(report.results[0].submitted_excerpt, '左手持伞')
  assert.equal(report.content.card_id, 'note')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByRole('combobox', { name: '验收方式' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('文本一致性').click()
  await page.getByText(/文字一致性：检查人物/).first().waitFor()
  const quality = await run('开始审看')
  assert.equal(admissions[1].body.quality, 'consistency')
  assert.equal(quality.results[0].submitted_excerpt, '左手持伞')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByText('按要求验收', { exact: true }).first().waitFor()
  await choose('日光')
  await page.getByRole('combobox', { name: '当前输出' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/当前输出.*位置 2$/).click()
  await page.getByText(/产物 1 份.*预计调用 1 次/).waitFor({ timeout: 4000 })
  const comparison = page.getByRole('region', { name: '产出依据与现稿' })
  await comparison.getByText('产出时输入').click({ timeout: 3500 })
  await comparison.getByText('晴空', { exact: true }).first().waitFor()
  await comparison.getByText('现稿输入').click()
  await comparison.getByText('雨夜', { exact: true }).first().waitFor()
  const image = await run('检查所选产物')
  assert.equal(image.basis.input.text, '晴空')
  assert.equal(image.basis.parameters.count, 3)
  assert.equal(image.product.position, 1)
  assert.equal(image.results.length, repair ? 2 : 1)
  assert.equal(image.results[0].outcome, 'nonconforming')
  assert.match(image.results[0].boundary, /所有权.*内心/)
  assert.equal(image.results[0].observed_media[0].description, '背景颜色可见')
  assert.equal(image.results[0].suggestion, '保留原件')
  assert.ok(image.omitted.some(item => item.reason.includes('音轨未核验')))
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '检查记录' }).click()
  const historyPanel = page.getByRole('region', { name: '检查报告' })
  await historyPanel.getByText('保留原件', { exact: true }).waitFor({ timeout: 4000 })
  await historyPanel.getByRole('button', { name: '定位当前卡片 · 日光' }).click({ timeout: 4000 })
  const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
  await editor.waitFor()
  assert.equal(await editor.textContent(), '雨夜')
  await page.getByRole('button', { name: '返回检查报告', exact: true }).click({ timeout: 4000 })
  await historyPanel.getByText('保留原件', { exact: true }).waitFor({ timeout: 4000 })
  const currentSource = historyPanel.getByRole('button', { name: '定位当前卡片 · 日光' })
  await page.waitForFunction(() => document.activeElement?.textContent.includes('定位当前卡片'), null, { timeout: 4000 })
  await currentSource.click()
  await editor.fill('雨夜撑伞')
  await page.keyboard.press('Escape')
  const prompt = async () => (await send(path)).document.cards.find(row => row.id === 'sun').prompt.segments[0].text
  for (let i = 0; i < 50 && (await prompt()) !== '雨夜撑伞'; i++) await page.waitForTimeout(100)
  assert.equal(await prompt(), '雨夜撑伞')
  if (repair) {
    const before = await send(controls)
    assert.equal(before.media_calls.length, 1)
    assert.equal(before.check_calls.length, 3)
    await page.reload()
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '检查记录' }).click()
    await historyPanel.getByText('未选花纹建议').waitFor({ timeout: 4000 })
    await historyPanel.getByRole('article').filter({ hasText: '确认光线' }).getByRole('button', { name: '请助手修改 · sun' }).click({ timeout: 4000 })
    const panel = page.getByRole('complementary', { name: '画布助手' })
    const comparison = panel.getByRole('region', { name: '正文差异' })
    await comparison.waitFor({ timeout: 10000 })
    const received = requests.join('')
    for (const value of ['用一个时刻组织提示词', '确认光线', '核对材料', '背景颜色可见', '保留原件', '雨夜撑伞']) assert.ok(received.includes(value), value)
    assert.doesNotMatch(received, /严禁发送|伞面花纹|未选花纹|听到雨声|左手持伞|晴空|月下雨停/)
    assert.match(await comparison.textContent(), /雨夜撑伞/)
    assert.match(await comparison.textContent(), /雨夜的街道/)
    assert.equal(await prompt(), '雨夜撑伞')
    await panel.getByRole('button', { name: '同意', exact: true }).click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
    assert.equal(await prompt(), '雨夜的街道')
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    for (const [action, expected] of [['撤销操作', '雨夜撑伞'], ['重做操作', '雨夜的街道']]) {
      await page.getByRole('button', { name: action, exact: true }).click()
      await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
      assert.equal(await prompt(), expected)
    }
    await page.reload()
    await openCanvasCard(page, 'sun')
    await editor.filter({ hasText: '雨夜的街道' }).waitFor()
    const original = (await send(endpoint('/checks/check/reports'))).find(row => row.id === image.id)
    assert.deepEqual(original.results, image.results)
    assert.ok(!original.repairs?.length)
    assert.equal(requests.length, 4)
    const after = await send(controls)
    assert.deepEqual(after.check_calls, before.check_calls)
    assert.deepEqual(after.media_calls, before.media_calls)
    assert.equal((await send(endpoint('/runtime'))).runs.length, 1)
    await page.goto('about:blank')
    const current = await send(path)
    current.document.cards.find(card => card.id === 'sun').config.count = 3
    await send(path, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
    const preview = await send(endpoint('/precheck'), { card_id: 'sun' })
    assert.ok(preview.preview_token)
    const next = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
    for (let i = 0; i < 100; i++) {
      const runs = (await send(endpoint('/runtime'))).runs
      if (runs.find(row => row.id === next.run_id)?.nodes[0]?.status === 'succeeded') break
      await page.waitForTimeout(150)
    }
    const reassess = async count => {
      await page.goto(url)
      await openCanvasCard(page, 'check')
      await page.getByRole('tab', { name: '产物验收' }).click()
      await choose('日光')
      await page.getByRole('combobox', { name: '当前输出' }).click()
      await page.locator('.ant-select-dropdown:visible').getByText(/当前输出.*位置 3$/).click()
      await page.getByText(/产物 1 份.*预计调用 1 次/).waitFor()
      assert.equal((await send(controls)).check_calls.length, count)
    }
    await reassess(3)
    const full = await run('检查所选产物')
    assert.equal(full.results.length, 2)
    await page.goto('about:blank')
    await reassess(4)
    const partial = await run('重新检查此项', page.locator('.generation-check-item').filter({ hasText: '核对伞面花纹' }))
    assert.equal(partial.results.length, 1)
    assert.ok(admissions[4].body.item_id)
    await page.reload()
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '检查记录' }).click()
    const rows = await send(endpoint('/checks/check/reports'))
    assert.equal(rows.length, 5)
    assert.equal(new Set(rows.map(row => row.id)).size, 5)
    for (const row of [image, full, partial]) assert.deepEqual(rows.find(item => item.id === row.id).results, row.results)
    for (const row of [full, partial]) {
      assert.equal(row.product.run_id, next.run_id)
      assert.equal(row.product.position, 2)
      assert.equal(row.basis.input.text, '雨夜的街道')
      assert.ok(!row.repair_id)
    }
    const calls = (await send(controls)).check_calls
    assert.equal(calls.length, 5)
    assert.deepEqual(calls.slice(2).map(row => row.pixels), [[[0, 128, 128]], [[255, 215, 0]], [[255, 215, 0]]])
    assert.equal(calls[3].requirements.length, 2)
    assert.equal(calls[4].requirements.length, 1)
    assert.match(JSON.stringify(calls[4].requirements), /核对伞面花纹/)
    assert.doesNotMatch(JSON.stringify(calls[4].requirements), /确认光线/)
    console.log('PASS selected issue repair and independent reassessments', id)
  } else {
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    const results = page.getByRole('complementary', { name: '画布成果' })
    await results.getByRole('button', { name: '镜头选片' }).click()
    await results.getByRole('button', { name: /选用 .* · 结果 3/ }).click({ timeout: 4000 })
    const selected = async () => (await send(path)).document.cards.find(card => card.id === 'door').production_positions[0].selection
    for (let i = 0; i < 50 && !(await selected()); i++) await page.waitForTimeout(100)
    assert.equal((await selected())?.position, 2)
    assert.equal((await send(endpoint('/runtime'))).runs.length, 1)
    assert.deepEqual((await send(endpoint('/checks/check/reports'))).find(row => row.id === image.id).results, image.results)
    await page.reload()
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '生成前检查' }).click()
    await choose('日光')
    const input = await run('检查')
    assert.equal(input.results[0].submitted_excerpt, '雨夜撑伞')
    const received = (await send(controls)).check_calls
    assert.equal(received.length, 4)
    assert.equal(received[0].output_text, '左手持伞')
    assert.deepEqual(received[2].pixels, [[0, 128, 128]])
    assert.equal(received[3].text, '雨夜撑伞')
    assert.ok(!JSON.stringify(received[2]).includes('雨夜'))
    assert.equal(received[1].requirements[0].quality_review, true)
    assert.ok(!JSON.stringify(received).includes('严禁发送'))
    await page.goto('about:blank')
    const subject = ['default', 'admin']
    const resubmit = () => page.request.post(admissions[0].url, { data: { ...admissions[0].body, request_id: crypto.randomUUID() } })
    await send(controls, { subject, read_only: true })
    assert.equal((await resubmit()).status(), 403)
    await send(controls, { subject })
    const current = await send(path)
    current.document.cards.find(row => row.id === 'note').text = '右手持伞'
    await send(path, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
    const stale = await resubmit()
    assert.equal(stale.status(), 409)
    assert.equal((await send(controls)).check_calls.length, 4)
    const history = await send(endpoint('/checks/check/reports'))
    assert.deepEqual(history.find(row => row.id === image.id).basis, image.basis)
    assert.deepEqual(history.map(row => row.id).sort(), [report.id, quality.id, image.id, input.id].sort())
    assert.equal(history.find(row => row.id === report.id).content.text, '左手持伞')
    console.log('PASS direct content, quality reset, published image 2, current input, revoked and stale rejection', id)
  }
} catch (error) {
  console.log(JSON.stringify((await send(controls)).check_calls).slice(-800))
  console.log((await page.locator('body').innerText()).slice(-900))
  throw error
} finally {
  if (repair) assistant.close()
  await cleanup()
}
