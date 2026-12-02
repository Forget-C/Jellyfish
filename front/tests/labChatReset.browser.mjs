import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { browserCleanup, browserOutput } from './browser-runtime.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-lab-reset-')
const origin = 'http://127.0.0.1:4928'
const server = await createServer({root, cacheDir: output + '/vite',
  server: {host: '127.0.0.1', port: 4928, strictPort: true}})
let browser
const cleanup = browserCleanup(() => ({browser, server}))
try {
  await server.listen()
  browser = await chromium.launch({headless: true, channel: process.env.PLAYWRIGHT_CHANNEL})
  const context = await browser.newContext({locale: 'zh-CN'})
  context.setDefaultTimeout(8000)
  await context.addInitScript(() => { window.__ENV = {BACKEND_URL: location.origin} })
  const first = await context.newPage()
  const second = await context.newPage()
  await second.setViewportSize({width: 375, height: 812})
  const existing = {id: 'chat', lab_type: 'chat', title: '待重置会话',
    updated_at: '2026-01-01', created_at: '2026-01-01'}
  const base = '/api/v1/studio/chat/sessions/chat/chat'
  const capabilities = ['compact', 'reset']
  const oldReply = {id: 'old-reply', role: 'assistant', sequence: 2, status: 'completed', content: '旧对话内容',
    payload: {turn_id: 'old'}}
  let generation = 0
  let taskRunning = true
  let resumeSecond = false
  let finishStaleSend
  const staleResponse = new Promise(resolve => { finishStaleSend = resolve })
  let staleSends = 0
  let newMessage
  const posted = []
  const snapshot = () => {
    const cursor = newMessage ? 10 : generation ? 8 : 5
    return {kind:'chat', session_id:'chat', cursor, capabilities, conversation_generation:generation,
      history:{session_id:'chat', cursor, capabilities, conversation_generation:generation,
        models:{text:generation ? 'default' : 'selected'}, active_turn:null, tool_calls:{},
        messages:generation ? (newMessage ? [newMessage] : []) : [oldReply]}}
  }
  const encode = event => 'id: ' + event.cursor + '\nevent: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n'
  const resetEvent = {session_id:'chat', turn_id:null, cursor:8, category:'conversation',
    type:'conversation.reset', payload:{conversation_generation:1}}
  const lateEvent = {session_id:'chat', turn_id:'old', cursor:7, category:'turn',
    type:'turn.completed', payload:{message:{...oldReply, id:'old-late', content:'迟到的旧对话'}, text:'迟到的旧对话'}}

  await context.route('**/api/**', async route => {
    const request = route.request()
    const {pathname, searchParams} = new URL(request.url())
    if (pathname === base + '/reset') {
      assert.equal(request.method(), 'POST')
      assert.equal(request.headers()['x-conversation-generation'], '0')
      if (taskRunning) return route.fulfill({status:409, json:{message:'LAB_CHAT_TASK_BUSY'}})
      generation++
      return route.fulfill({json:{data:snapshot()}})
    }
    if (pathname === base + '/snapshot') return route.fulfill({json:{data:snapshot()}})
    if (pathname === base + '/events') {
      const after = Number(searchParams.get('after') ?? 0)
      const canReplay = request.frame().page() !== second || resumeSecond
      let wire = ': keep-alive\n\n'
      if (generation && after < 8 && canReplay) wire += encode(resetEvent) + encode(lateEvent)
      if (newMessage && after < 10 && canReplay) wire += encode({
        session_id:'chat', turn_id:newMessage.payload.turn_id, cursor:10, category:'turn',
        type:'turn.completed', payload:{message:newMessage, text:newMessage.content},
      })
      return route.fulfill({contentType:'text/event-stream', body:wire})
    }
    if (pathname === base + '/turns') {
      const body = request.postDataJSON()
      const requested = Number(request.headers()['x-conversation-generation'])
      posted.push({requested, text:body.text, files:body.file_ids})
      if (requested < generation) {
        staleSends++
        await staleResponse
        return route.fulfill({status:409, json:{message:'CHAT_CONVERSATION_CHANGED'}})
      }
      assert.equal(requested, generation)
      newMessage = {id:'new-reply', role:'assistant', sequence:4, status:'completed', content:'新对话的回复',
        payload:{turn_id:body.request_id}}
      return route.fulfill({status:202, json:{data:{session_id:'chat', turn_id:body.request_id, cursor:8}}})
    }
    const data = pathname.endsWith('/experiment-sessions') ? (searchParams.get('lab_type') === 'chat' ? [existing] : [])
      : pathname.endsWith('/model-settings') ? {default_text_model_id:'default'}
      : pathname.endsWith('/models/default') ? {id:'default', name:'默认主模型'}
      : pathname.endsWith('/models/selected') ? {id:'selected', name:'旧主模型'}
      : pathname.endsWith('/files/upload') ? {id:'attachment', name:'待清理素材.png', type:'image'}
      : []
    return route.fulfill({json:{data}})
  })

  const draft = page => page.getByRole('textbox', {name:'聊天消息'})
  const attachment = page => page.getByRole('button', {name:'移除素材：待清理素材.png'})
  await Promise.all([first, second].map(async page => {
    await page.goto(origin + '/lab?session=chat')
    await page.getByText(oldReply.content, {exact:true}).waitFor()
    await page.getByRole('button', {name:'旧主模型', exact:true}).waitFor()
    await draft(page).fill('旧草稿')
    await page.locator('input[type=file]').setInputFiles({name:'待清理素材.png', mimeType:'image/png', buffer:Buffer.from('fixture')})
    await attachment(page).waitFor()
  }))
  const moreActions = first.getByRole('button', {name:'更多会话操作'})
  const resetAction = first.getByRole('menuitem', {name:'重置对话', exact:true})
  await moreActions.press('Enter')
  await resetAction.press('Enter')
  const confirmation = first.getByRole('dialog', {name:'永久清除对话「待重置会话」', exact:true})
  await confirmation.getByRole('button', {name:'取消', exact:true}).waitFor()
  await first.waitForFunction(() => document.activeElement?.textContent?.trim() === '取消')
  await first.keyboard.press('Escape')
  await confirmation.waitFor({state:'hidden'})
  await first.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '更多会话操作')
  await moreActions.press('Enter')
  await resetAction.press('Enter')
  await confirmation.getByRole('button', {name:'永久清除对话', exact:true}).click()
  await confirmation.getByText('请等待生成任务结束，再重置对话。', {exact:true}).waitFor()
  assert.equal(await draft(first).inputValue(), '旧草稿')
  await attachment(first).waitFor()
  taskRunning = false
  await confirmation.getByRole('button', {name:'永久清除对话', exact:true}).click()
  await confirmation.waitFor({state:'hidden'})
  await attachment(first).waitFor({state:'hidden'})
  assert.equal(await draft(first).inputValue(), '')
  await first.getByRole('button', {name:'默认主模型', exact:true}).waitFor()
  await first.getByText(oldReply.content, {exact:true}).waitFor({state:'hidden'})

  const attempted = second.waitForRequest(request => request.url().endsWith('/turns'))
  await second.getByRole('button', {name:'发送', exact:true}).click()
  await attempted
  await draft(second).fill('第二个窗口断线期间的编辑')
  await second.locator('input[type=file]').setInputFiles({name:'待清理素材.png', mimeType:'image/png', buffer:Buffer.from('fixture')})
  await attachment(second).waitFor()
  resumeSecond = true
  await second.getByRole('button', {name:'默认主模型', exact:true}).waitFor()
  finishStaleSend()
  await second.getByText(oldReply.content, {exact:true}).waitFor({state:'hidden'})
  assert.equal(await second.getByText(lateEvent.payload.text, {exact:true}).count(), 0)
  assert.equal(await attachment(second).count(), 0)
  assert.equal(await draft(second).inputValue(), '')
  assert.equal(staleSends, 1)

  await first.reload()
  await first.getByRole('button', {name:'默认主模型', exact:true}).waitFor()
  assert.equal(await first.getByText(oldReply.content, {exact:true}).count(), 0)
  await draft(second).fill('重置后的消息')
  await second.getByRole('button', {name:'发送', exact:true}).click()
  await second.getByText('新对话的回复', {exact:true}).waitFor()
  assert.deepEqual(posted, [
    {requested:0, text:'旧草稿', files:['attachment']},
    {requested:1, text:'重置后的消息', files:[]},
  ])
  await second.screenshot({path: output + '/lab-reset-narrow.png'})
} finally {
  await cleanup()
}
