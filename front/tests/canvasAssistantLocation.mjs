import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { storyboardCanvasApi, storyboardCanvasPath } from './storyboard-canvas-fixture.mjs'

export async function verifyCanvasLocation({ page, panel, open, base, api, canvasApi, canvasChatApi, free, scene,
  readCanvasChat, locationRequests, slowReplyStarted, acceptSlowReply, consecutiveQuestions }) {
  const save = async (url, body, method = 'POST', headers = {}) => {
    const response = await fetch(url, { method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const chapters = api + '/api/v1/studio/chapters'
  await save(chapters, { id: 'spring', project_id: 'canvas-project', index: 5, title: '春天', raw_text: '天亮了。' })
  const chapter = await save(chapters + '/spring/canvases?project_id=canvas-project&request_id=' + crypto.randomUUID())
  const url = canvas => canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
  const enter = async canvas => {
    if (canvas === chapter) {
      await page.goto(base + '/projects/canvas-project?tab=chapters&canvases=spring')
      await page.getByText(canvas.document.name, { exact: true }).first().click()
      await page.waitForURL('**/canvases/' + canvas.id)
    } else await page.goto(base + (canvas === free ? '/canvases/' + canvas.id : storyboardCanvasPath(canvas)))
    const target = page.locator('[data-card-id="target"]')
    await target.click()
    assert.ok((await target.innerText()).includes('同名卡'))
    assert.ok((await target.innerText()).includes(canvas.document.name))
    await open()
    const history = await readCanvasChat(canvas.id)
    assert.equal(history.session_id, canvas.id)
    return history
  }
  const send = async text => {
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
    await panel.getByRole('button', { name: '发送消息' }).click()
  }
  const foreignHeaders = { 'X-Canvas-Test-Subject': 'foreign' }
  const foreign = await save(canvasApi, { name: free.document.name }, 'POST', foreignHeaders)
  for (const canvas of [free, scene, chapter, foreign]) {
    assert.equal(canvas.project_id, canvas === free || canvas === foreign ? null : 'canvas-project')
    const document = { ...canvas.document,
      display_titles: { ...canvas.document.display_titles, 'card:target': '同名卡' }, cards: [...canvas.document.cards,
      { id: 'target', type: 'content.text', text: canvas === foreign ? '异租户资料' : '雨景\n' + canvas.document.name }] }
    await save(url(canvas), { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document }, 'PUT',
      canvas === foreign ? foreignHeaders : {})
  }
  for (const path of [url(foreign), canvasChatApi + '/' + foreign.id + '/snapshot']) {
    const result = await page.request.get(path)
    assert.ok([403, 404].includes(result.status()))
    assert.doesNotMatch(await result.text(), /异租户资料/)
  }
  assert.equal((await enter(scene)).turns.length, 0)
  await enter(free)
  assert.equal(locationRequests.length, 0)
  await send('自由二')
  await Promise.race([slowReplyStarted, delay(8000).then(() => { throw Error('自由咨询未送达') })])
  assert.equal(locationRequests.length, 1)
  assert.ok(locationRequests[0].includes(free.document.name))
  assert.ok(!locationRequests[0].includes(scene.document.name))
  const pending = (await readCanvasChat(free.id)).pending_request.request_id
  assert.equal((await enter(scene)).turns.length, 0)
  acceptSlowReply()
  assert.equal((await enter(chapter)).turns.length, 0)
  await enter(free)
  await panel.getByText('答复 自由二', { exact: true }).waitFor()
  const response = await fetch(canvasChatApi + '/' + free.id + '/events?follow=false')
  const events = (await response.text()).split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)))
  assert.ok(events.some(event => event.type === 'turn.completed' && event.turn_id === pending))
  assert.ok(events.every(event => event.session_id === free.id))
  assert.equal(locationRequests.length, 1)
  const completed = await readCanvasChat(free.id)
  assert.equal(completed.turns.length, 1)
  assert.deepEqual(completed.turns[0].context.target_card_ids, ['target'])
  await save(storyboardCanvasApi(canvasApi, scene.id, '/assistant/model'), { model_id: 'browser-tool-model' }, 'PATCH')
  await enter(scene)
  await send(consecutiveQuestions)
  const question = panel.getByRole('form', { name: '创作问题' }).getByText('先确认情绪')
  await question.waitFor()
  const paused = await readCanvasChat(scene.id)
  assert.ok(paused.pending_request.request_id)
  const count = locationRequests.length
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await panel.waitFor({ state: 'hidden' })
  await open()
  await question.waitFor()
  assert.deepEqual((await readCanvasChat(scene.id)).pending_request, paused.pending_request)
  assert.ok(count > 1)
  assert.deepEqual((await enter(free)).turns, completed.turns)
  assert.equal(await question.count(), 0)
  assert.equal((await enter(chapter)).turns.length, 0)
  assert.equal(await question.count(), 0)
  assert.deepEqual((await enter(scene)).pending_request, paused.pending_request)
  await question.waitFor()
  for (const subject of ['denied', 'foreign']) {
    for (const canvas of [free, scene, chapter]) {
      for (const path of [url(canvas), canvasChatApi + '/' + canvas.id + '/snapshot',
        canvasChatApi + '/' + canvas.id + '/events?follow=false']) {
        const result = await page.request.get(path, { headers: { 'X-Canvas-Test-Subject': subject } })
        assert.ok([403, 404].includes(result.status()), subject + ' ' + path + ' ' + result.status())
        assert.doesNotMatch(await result.text(), /自由二|先确认情绪|雨景/)
      }
    }
  }
  assert.equal(locationRequests.length, count)
  await enter(chapter)
  await send('请规划独立节拍')
  const summary = panel.getByText('已汇总章节节拍', { exact: true })
  await summary.waitFor()
  const task = (await readCanvasChat(chapter.id)).turns[0].subtasks
  assert.equal(task.length, 1)
  assert.equal(task[0].status, 'completed', JSON.stringify(task))
  assert.equal(JSON.parse(JSON.parse(locationRequests.at(-2)).messages.at(-1).content).任务, '规划章节节拍')
  assert.ok(locationRequests.at(-1).includes('保留反应镜头'))
  assert.equal(task[0].result, '保留反应镜头')
  assert.equal(locationRequests.length, count + 3)
  assert.deepEqual((await enter(free)).turns, completed.turns)
  assert.equal(await summary.count(), 0)
  assert.deepEqual((await enter(scene)).pending_request, paused.pending_request)
  assert.deepEqual((await enter(chapter)).turns[0].subtasks, task)
  await summary.waitFor()
  assert.equal(locationRequests.length, count + 3)
  assert.ok(locationRequests.every(body => !body.includes('异租户资料')))
  console.log('双画布咨询、切换、待答恢复及身份隔离通过，提供方实收', locationRequests.length)
}

// 受控提供方只给出模型选择与文字，委派、加载技能、复核及保存均走实际宿主。
export function locationReply(messages, last) {
  if (messages.some(message => message.role === 'system' && message.content.includes('不得写入画布、审批、提交生成或继续委派'))) {
    return '保留反应镜头'
  }
  if (last.includes('请复核并综合以下专项任务回执')) {
    return '已汇总章节节拍'
  }
  if (last.endsWith('请规划独立节拍')) {
    return JSON.stringify({ delegations: [{ id: 'beat', role: 'storyboard-design', task: '规划章节节拍', card_ids: ['target'] }] })
  }
}
