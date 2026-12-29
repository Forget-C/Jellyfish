import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

let requests = 0
const assistant = await startAssistant(() => {
  requests++
  return { role: 'assistant', content: '规则编写不应请求模型' }
})
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-prompt-body-', port: 19322, apiPort: 18322, env: { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url, CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const shot = { id: 'rain', type: 'direction.shot', name: '雨停', production_positions: [
    { purpose: 'segment', position_id: 'original', intent: '原版敲一次' },
  ], alternatives: [{ alternative_id: 'alternate', replaces: ['original'], production_positions: [
    { purpose: 'segment', position_id: 'p2', use_seconds: 4, start: '门闭', intent: '敲三次后转身', end: '背向门', handoff: '等待上镜画面' },
  ] }], productions: [{ model_card_id: 'clip', role: 'segment' }, { model_card_id: 'draft', role: 'segment', position_id: 'p2' },
    { model_card_id: 'attempt', role: 'segment', position_id: 'p2' }] }
  const unresolved = { id: 'unresolved', type: 'direction.shot', production_positions: [
    { purpose: 'video', position_id: 'whole', start: '门闭', intent: '参考 @图片', end: '门开' },
  ], productions: [{ model_card_id: 'waiting', role: 'segment', position_id: 'whole' }] }
  const text = '雨停后，人物穿过长廊。'.repeat(100)
  const clip = { id: 'clip', type: 'model.video', model_id: 'story-video-model', prompt: { segments: [{ id: 'body', kind: 'text', text }] } }
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: 'frame.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCFgAAAHUASELh2rEAAAAAElFTkSuQmCC', 'base64') },
  } })
  assert.ok(upload.ok(), await upload.text())
  const frame = { id: 'frame', type: 'content.image', file_id: (await upload.json()).data.id }
  const binding = { id: 'start', input_port: 'first_frame', source: { canvas_id: id, card_id: 'frame', port_id: 'image', position: 0 } }
  const blank = { ...clip, config: { seconds: 5 }, prompt: { segments: [] } }
  shot.productions.push({ model_card_id: 'bound', role: 'segment', position_id: 'p2' })
  shot.productions.push({ model_card_id: 'late', role: 'segment', position_id: 'p2' })
  document.cards.push({ ...clip, id: 'late', config: { seconds: 5 } }, unresolved, { ...blank, id: 'waiting' }, { id: 'empty', type: 'direction.shot' }, shot, clip,
    { ...clip, id: 'attempt', config: { seconds: 5 },
      prompt: { segments: [...clip.prompt.segments, { id: 'sound', kind: 'reference', binding_id: 'foley' }] },
      input_bindings: [{ id: 'foley', input_port: 'text', source: { canvas_id: id, card_id: 'noise', port_id: 'text', position: 0 } }] },
    { id: 'noise', type: 'content.text', text: '敲门声' }, { ...clip, id: 'free' }, { ...blank, id: 'draft' }, frame, { ...blank, id: 'bound', input_bindings: [binding] })
  document.edges = [{ id: 'foley', source_card: 'noise', source_port: 'text', target_card: 'attempt', target_port: 'text' },
    { id: 'start', source_card: 'frame', source_port: 'image', target_card: 'bound', target_port: 'first_frame' }]
  document.input_order = { attempt: { text: ['foley'] }, bound: { first_frame: ['start'] } }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  const original = await send(path)
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const openShot = id => page.locator('article[data-card-id="' + id + '"]').press('Enter')
  const button = name => page.getByRole('button', { name, exact: true })
  const design = page.getByRole('dialog', { name: '按设计编写' })
  for (const target of ['waiting', 'bound']) {
    await openShot(target)
    await button('按镜头编写').click()
    await design.getByText('请核对参与者身份与素材引用').waitFor({ timeout: 4000 })
    assert.equal(await design.getByRole('button', { name: '填入正文' }).count(), 0)
    await design.getByRole('button', { name: /Close|关闭/ }).click()
    await design.waitFor({ state: 'hidden' })
  }
  assert.deepEqual(await send(path), original)
  await openShot('empty')
  await button('规划制作').waitFor({ timeout: 5000 })
  await button('更多制作操作').click()
  await page.getByRole('menuitem', { name: '编写提示词', exact: true }).click()
  await page.getByText('请先创建生成卡或关联已有生成卡').waitFor()
  await button('取消').last().click()
  await page.reload()
  await openShot('rain')
  await button('创建生成卡').waitFor()
  await button('更多制作操作').click()
  await page.getByRole('menuitem', { name: '编写提示词', exact: true }).click()
  await page.getByRole('dialog', { name: '智能编写' }).getByRole('button', { name: /Close|关闭/ }).click()
  const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
  await button('重新编写').waitFor()
  assert.equal(await editor.getAttribute('contenteditable'), 'false')
  assert.ok(await editor.evaluate(el => el.scrollHeight > el.clientHeight))
  await page.getByRole('region', { name: '关联区' }).getByText(/雨停.*制作片段/).waitFor()
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '按设计编写' }).click({ timeout: 5000 })
  await design.getByText('请在镜头卡中指定唯一制作位置').waitFor()
  await design.getByRole('button', { name: /Close|关闭/ }).click()
  assert.equal(await editor.textContent(), text)
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '查看完整执行提示词' }).click()
  const preview = page.getByRole('dialog', { name: '完整执行提示词' })
  await preview.getByText(/雨停后，人物穿过长廊/).first().waitFor()
  await preview.getByRole('button', { name: /Close|关闭/ }).click()
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '编辑提示词', exact: true }).click()
  await button('继续编辑').click()
  await editor.fill('不应发出')
  assert.ok(await button('预检运行').isDisabled())
  await button('取消编辑').click()
  assert.equal(await editor.textContent(), text)
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '编辑提示词', exact: true }).click()
  await editor.fill('雨停后回望')
  await button('保存修改').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await button('撤销操作').click()
  assert.equal(await editor.textContent(), text)
  await button('重做操作').click()
  assert.equal(await editor.textContent(), '雨停后回望')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await page.locator('article[data-card-id="free"]').press('Enter')
  assert.equal(await editor.getAttribute('contenteditable'), 'true')
  const expected = '交接：等待上镜画面\n起始状态：门闭\n对应意图：敲三次后转身\n结束状态：背向门\n预计使用 4 秒，生成余量 1 秒'
  await openShot('draft')
  await button('按镜头编写').click()
  await design.getByText(expected, { exact: true }).waitFor({ timeout: 5000 })
  await design.getByRole('button', { name: /Close|关闭/ }).click()
  await openShot('rain')
  await page.getByRole('button', { name: /^备选 1 · 片段/ }).click()
  await button('查看生成卡').waitFor()
  const choose = async () => {
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '编写提示词', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '选择编写目标' })
    await dialog.getByRole('button', { name: /attempt/ }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: /clip/ }).count(), 0)
    return dialog
  }
  await (await choose()).getByRole('button', { name: '取消' }).click()
  await (await choose()).getByRole('button', { name: /draft/ }).click()
  await design.getByText(expected, { exact: true }).waitFor({ timeout: 5000 })
  await design.getByRole('button', { name: '填入正文' }).click({ timeout: 5000 }).catch(async error => {
    throw new Error(await design.innerText(), { cause: error })
  })
  assert.match(await editor.textContent(), /等待上镜画面.*门闭.*敲三次后转身.*背向门/s)
  assert.doesNotMatch(await editor.textContent(), /原版敲一次/)
  await button('撤销操作').click()
  assert.doesNotMatch(await editor.textContent(), /敲三次/)
  await button('按镜头编写').waitFor()
  await button('重做操作').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await openShot('attempt')
  for (const decision of ['保留原稿', '采用整份提示词']) {
    await button('提示词操作').click()
    await page.getByRole('menuitem', { name: '按设计编写' }).click()
    const before = design.getByRole('textbox', { name: '当前正文' })
    await before.waitFor({ timeout: 4000 })
    assert.equal(await before.textContent(), text + '〔@文本1 · foley · noise · 敲门声〕')
    assert.equal(await design.getByRole('textbox', { name: '候选正文' }).textContent(), expected + '〔@文本1 · foley · noise · 敲门声〕')
    assert.equal((await send(path)).document.cards.find(card => card.id === 'attempt').prompt.segments[0].text, text)
    await design.getByRole('button', { name: decision }).click()
    await design.waitFor({ state: 'hidden' })
  }
  await button('撤销操作').click()
  assert.ok((await editor.textContent()).includes(text))
  await button('重做操作').click()
  assert.match(await editor.textContent(), /敲三次/)
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await openShot('draft')
  await button('预检运行').press('Enter')
  const run = page.getByRole('dialog', { name: '运行预检', exact: true })
  await run.getByText(/敲三次后转身/).first().waitFor()
  await button('返回画布').click()
  await openShot('late')
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '按设计编写' }).click()
  await design.getByRole('textbox', { name: '当前正文' }).waitFor()
  const remote = await send(path)
  remote.document.cards.find(card => card.id === 'late').prompt.segments[0].text = '等待时另存的新稿'
  await send(path, { request_id: crypto.randomUUID(), expected_revision: remote.revision, document: remote.document }, 'PUT')
  await design.getByRole('button', { name: '采用整份提示词' }).click()
  await page.getByRole('dialog', { name: '核对画布内容' }).waitFor()
  await send(controls, { subject: ['default', 'reader'] })
  const other = await device({ viewport: { width: 390, height: 844 } })
  const saved = await storyboardRequests(other, controls).send(path)
  assert.equal(saved.document.cards.find(card => card.id === 'clip').prompt.segments[0].text, '雨停后回望')
  assert.equal(saved.document.cards.find(card => card.id === 'late').prompt.segments[0].text, '等待时另存的新稿')
  const drafted = saved.document.cards.find(card => card.id === 'draft')
  assert.deepEqual(drafted.prompt.segments.map(part => [part.kind, part.text]), [['text', expected]])
  assert.deepEqual(drafted.input_bindings ?? [], [])
  assert.deepEqual(saved.document.cards.find(card => card.id === 'waiting').prompt.segments, [])
  for (const target of ['bound', 'frame']) {
    assert.deepEqual(saved.document.cards.find(card => card.id === target), original.document.cards.find(card => card.id === target))
  }
  assert.deepEqual(saved.document.edges, original.document.edges)
  assert.equal(saved.document.cards.find(card => card.id === 'rain').name, '雨停')
  const adopted = saved.document.cards.find(card => card.id === 'attempt')
  assert.equal(adopted.prompt.segments[0].text, expected)
  assert.equal(adopted.prompt.segments[1].binding_id, 'foley')
  assert.equal(adopted.input_bindings[0].source.card_id, 'noise')
  assert.equal(saved.document.cards.find(card => card.id === 'free').prompt.segments[0].text, text)
  await other.goto(page.url())
  await other.locator('article[data-card-id="clip"]').press('Enter')
  await other.getByRole('textbox', { name: '模型正文' }).filter({ hasText: '雨停后回望' }).waitFor()
  await other.getByRole('button', { name: '提示词操作' }).waitFor()
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  assert.equal(requests, 0)
  console.log('Prompt body passed', id)
} finally { assistant.close(); await cleanup() }
