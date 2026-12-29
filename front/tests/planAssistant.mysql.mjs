import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
assert.equal(db.protocol, 'mysql+aiomysql:')
assert.equal(db.hostname, '127.0.0.1')
assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
const eligibility = process.argv.includes('--eligibility')
const requests = []
const openGoal = eligibility || process.argv.includes('--open-goal')
const advice = '第一场沿用固定全景。第二场敲门缺摄影，拟提交一次摄影候选，停在核对。第三场开门待选空镜或跟拍。未受理。'
const received = []
const provider = await startAssistant((messages, _, metadata) => {
  requests.push(metadata)
  received.push(JSON.stringify(messages))
  if (eligibility && !metadata.tools?.length) return { role: 'assistant', content: '机位可以靠近门框。' }
  return messages.some(m => m.tool_call_id === 'skill')
    ? { role: 'assistant', content: openGoal ? advice : '建议贴近门框。' }
    : { role: 'assistant', tool_calls: [{ id: 'skill', index: 0, type: 'function',
        function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
})
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'plan-assistant-', port: eligibility ? 39115 : openGoal ? 39114 : 39101, apiPort: eligibility ? 38115 : openGoal ? 38114 : 38101, env: {
    CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }),
  },
}).catch(error => { provider.close(); throw error })
async function run() {
  console.log(output)
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { send: reread } = storyboardRequests(await device(), controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '雨夜', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const lines = ['第一场关灯', '第二场敲门']
  if (openGoal) lines.push('第三场开门', '第四场天亮')
  const scenes = lines.map((text, i) => ({ id: 's' + i, location: '门外', items: [{ id: 'a' + i, kind: 'action', text }] }))
  const chapter = await send(path, { structured_script: { scenes } }, 'PATCH')
  const create = async name => {
    const url = path + '/shooting-plans/' + crypto.randomUUID()
    const edit_token = crypto.randomUUID()
    await send(url, { name, edit_token, basis_version: chapter.basis_version, revision: 0 }, 'PUT')
    await send(url + '/editor', { action: 'release', edit_token })
    return url
  }
  const a = await create('门外长镜')
  const b = await create('独立讨论')
  const before = await send(a)
  const canvases = path + '/canvases?project_id=canvas-project'
  const original = await send(canvases)
  const open = async name => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await page.getByRole('row').filter({ hasText: '雨夜' }).getByRole('button', { name: '画布', exact: true }).click()
    await click(name)
  }
  await open('门外长镜')
  if (openGoal) {
    await click('编辑导演决定')
    await page.getByRole('textbox', { name: '决定内容' }).fill('保持悬念')
    await click('保存并采用')
    await page.getByText('已采用 · 导演阐述').waitFor()
    await click('编辑摄影方向')
    const scene = page.getByLabel('摄影场次')
    await scene.selectOption('s0')
    await page.getByLabel('本场摄影方向', { exact: true }).fill('固定全景')
    await click('采用摄影方向')
    await click('编辑摄影方向')
    await scene.selectOption('s3')
    await click('打开方案助手')
    const initial = await reread(a)
    const tasks = async () => (await reread(api + '/api/v1/film/tasks?project_id=canvas-project')).items.map(t => t.task_id)
    const previous = await tasks()
    await page.getByLabel('给方案助手发消息').fill('怎样让前三场更紧张')
    await click('发送消息')
    await page.getByText(advice).waitFor()
    assert.equal(received.length, 2)
    for (const line of lines.slice(0, 3)) assert.ok(received[0].includes(line), line)
    const prompt = JSON.parse(received[0]).find(message => message.role === 'system').content
    assert.match(prompt, /"已采用"\s*:\s*"固定全景"/)
    assert.equal(prompt.match(/"专业设计"\s*:\s*"缺项"/g)?.length, 2)
    assert.doesNotMatch(received[0], /第四场天亮/)
    const [turn] = await reread(a + '/assistant')
    assert.match(turn.label, /前 3 场/)
    const invalid = await page.request.post(a + '/assistant', { data: {
      ...turn.command, request_id: crypto.randomUUID(), text: '如何让前五场更紧张',
    } })
    assert.equal(invalid.status(), 409)
    assert.ok(turn.skills.some(skill => skill.id === 'script-planning'))
    assert.deepEqual(await reread(a), initial)
    assert.deepEqual(await tasks(), previous)
    assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
    await click('收起方案助手')
    await scene.selectOption('s1')
    const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click('授权生成本场摄影')
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await page.getByText('摄影候选待核对', { exact: true }).waitFor()
    await click('打开方案助手')
    await page.getByText(advice).waitFor()
    const result = await reread(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded')
    assert.deepEqual(await tasks(), [task, ...previous])
    const { direction_calls: calls, media_calls: media } = await send(controls)
    assert.equal(calls.length, 2)
    assert.deepEqual(JSON.parse(calls[1].at(-1)).scenes.map(s => s.id), ['s1'])
    assert.doesNotMatch(JSON.stringify(calls), /第一场关灯|第三场开门|第四场天亮/)
    assert.deepEqual(media, [])
    assert.deepEqual(await reread(a), initial)
    assert.deepEqual(await reread(a + '/assistant'), [turn])
    assert.equal(received.length, 2)
    if (eligibility) {
      const tools = requests[0].tools.map(t => t.function.name)
      assert.deepEqual(tools.sort(), ['load_canvas_skill', 'read_canvas_skill_example'])
      const stale = await page.request.post(a + '/direction-tasks', { data: {
        ...response.request().postDataJSON(), request_id: crypto.randomUUID(), edit_token: crypto.randomUUID(),
      } })
      assert.equal(stale.status(), 409, await stale.text())
      const llm = api + '/api/v1/llm'
      await send(llm + '/models/' + turn.model_id, { capability_profile: { tool_results: false, video_inputs: false } }, 'PATCH')
      await page.getByLabel('给方案助手发消息').fill('请调用工具审看视频，再讨论机位')
      const pending = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
      await click('发送消息')
      const discussion = await pending
      assert.ok(discussion.ok(), await discussion.text())
      const last = (await reread(a + '/assistant')).at(-1)
      assert.equal(last.model_id, turn.model_id)
      assert.equal(requests.at(-1).model, requests[0].model)
      assert.equal(requests.at(-1).tools?.length ?? 0, 0)
      assert.match(last.reply, /不支持.*工具/)
      assert.match(last.reply, /视频.*手动/)
      assert.match(last.reply, /机位可以靠近门框/)
      await page.getByText(/不支持.*工具/).waitFor()
      const unavailable = await page.request.post(a + '/assistant', { data: {
        ...last.command, request_id: crypto.randomUUID(), text: '/missing-skill 请用这个专业方法分析',
      } })
      assert.equal(unavailable.status(), 409)
      assert.match(await unavailable.text(), /技能不可用.*手动/)
      assert.equal(requests.length, 3)
      assert.deepEqual(await tasks(), [task, ...previous])
      assert.deepEqual(await reread(a), initial)
      assert.deepEqual((await send(controls)).media_calls, [])
    }
    console.log(turn.command.request_id, task, result.status)
    return
  }
  await click('编辑摄影方向')
  await page.getByLabel('摄影场次').selectOption('s1')
  await click('打开方案助手')
  await page.getByLabel('给方案助手发消息').fill('只讨论机位')
  const post = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
  await click('发送消息')
  const response = await post
  assert.ok(response.ok(), await response.text())
  await page.getByText('建议贴近门框。').waitFor()
  assert.equal(received.length, 2)
  assert.match(received[0], /第二场敲门/)
  assert.doesNotMatch(received[0], /实施步骤与涉及的卡片|转换为可审批的修改提案/)
  assert.doesNotMatch(received[0], /第一场关灯|独立讨论/)
  assert.match(received[1], /shot-staging/)
  const [turn] = await reread(a + '/assistant')
  assert.match(turn.label, /门外长镜 · 摄影 · 第 2 场 .*依据：已采用剧本/)
  assert.ok(turn.skills.some(skill => skill.id === 'shot-staging'))
  assert.deepEqual(await send(a + '/assistant', turn.command), turn)
  for (const command of [{ ...turn.command, text: '改稿' }, { ...turn.command, request_id: crypto.randomUUID(), scene_id: 'missing' }]) {
    const invalid = await page.request.post(a + '/assistant', { data: command })
    assert.equal(invalid.status(), 409)
  }
  assert.equal(received.length, 2)
  await click('返回画布列表')
  await open('独立讨论')
  await click('编辑摄影方向')
  await click('打开方案助手')
  await page.getByLabel('给方案助手发消息').waitFor()
  assert.equal(await page.getByText('只讨论机位').count(), 0)
  assert.deepEqual(await reread(b + '/assistant'), [])
  await page.getByLabel('给方案助手发消息').fill('独立讨论一场')
  await click('发送消息')
  await page.getByText('建议贴近门框。').waitFor()
  assert.equal(received.length, 4)
  assert.match(received[2], /第一场关灯/)
  assert.doesNotMatch(received[2], /第二场敲门|门外长镜|只讨论机位/)
  await click('返回画布列表')
  await send(api + '/api/v1/llm/model-settings', { default_text_model_id: null }, 'PUT')
  await open('门外长镜')
  await click('打开方案助手')
  await page.getByText('建议贴近门框。').waitFor()
  assert.equal(await page.getByLabel('摄影场次').inputValue(), 's1')
  assert.equal(await page.getByText('独立讨论一场').count(), 0)
  await page.getByLabel('给方案助手发消息').fill('再讨论机位')
  const denied = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
  await click('发送消息')
  assert.equal((await denied).status(), 503)
  await page.getByText('建议贴近门框。').waitFor()
  assert.equal(await page.getByLabel('给方案助手发消息').inputValue(), '再讨论机位')
  await click('返回画布列表')
  assert.equal(received.length, 4)
  assert.deepEqual(await reread(a + '/assistant'), [turn])
  assert.deepEqual(await reread(a), before)
  assert.deepEqual(await reread(canvases), original)
  assert.deepEqual((await send(controls)).media_calls, [])
}
try { await run() } finally { await cleanup(); provider.close() }
