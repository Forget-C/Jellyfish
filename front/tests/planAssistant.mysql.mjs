import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
assert.equal(db.protocol, 'mysql+aiomysql:')
assert.equal(db.hostname, '127.0.0.1')
assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
const received = []
const provider = await startAssistant(messages => {
  received.push(JSON.stringify(messages))
  return messages.some(m => m.tool_call_id === 'skill')
    ? { role: 'assistant', content: '建议贴近门框。' }
    : { role: 'assistant', tool_calls: [{ id: 'skill', index: 0, type: 'function',
        function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
})
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'plan-assistant-', port: 39101, apiPort: 38101, env: {
    CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }),
  },
}).catch(error => { provider.close(); throw error })
try {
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
  const scenes = ['第一场关灯', '第二场敲门'].map((text, i) => ({ id: 's' + i, location: '门外', items: [{ id: 'a' + i, kind: 'action', text }] }))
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
} finally { await cleanup(); provider.close() }
