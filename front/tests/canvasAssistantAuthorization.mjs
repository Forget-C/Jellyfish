import assert from 'node:assert/strict'
import { storyboardCanvasPath } from './storyboard-canvas-fixture.mjs'

/** Stage both instructions before starting the Worker so a later edit cannot race admission. */
export async function verifyAuthorization({ page, panel, open, base, canvasApi, canvasChatApi, free, scene,
  readCanvasChat, startWorker, videoRequests }) {
  const staged = []
  for (const canvas of [free, scene]) {
    const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
    const url = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
    const request = async (path = '', body, method = body ? 'POST' : 'GET') => {
      const response = await fetch(canvasApi + '/' + canvas.id + path + query, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      assert.ok(response.ok, await response.clone().text())
      return (await response.json()).data
    }
    const save = current => request('', { request_id: crypto.randomUUID(),
      expected_revision: current.revision, document: current.document }, 'PUT')
    const generation = async () => (await readCanvasChat(canvas.id, query)).turns.at(-1).generation
    const prompt = canvas.project_id ? '窗边特写' : '街角远景'
    const original = await request()
    original.document.cards.push({ id: 'target', type: 'model.video', model_id: 'original-video-generator',
      prompt: { segments: [{ id: 'text', kind: 'text', text: prompt }] }, config: { ratio: '16:9', seconds: 4 } })
    await save(original)
    await page.goto(url)
    await page.locator('[data-card-id="target"]').click()
    await open()
    const current = await request()
    const plan = await request('/precheck', { card_id: 'target' })
    assert.equal(plan.can_run, true, JSON.stringify(plan.diagnostics))
    assert.equal(plan.revision, current.revision)
    assert.equal(plan.card_id, 'target')
    assert.equal(plan.input.text, prompt)
    const send = async text => {
      const receipt = page.waitForResponse(response => response.request().method() === 'POST'
        && response.url().includes('/' + canvas.id + '/turns'))
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
      assert.equal((await receipt).status(), 202)
    }
    await panel.getByRole('button', { name: '添加素材或引用', exact: true }).press('Enter')
    const choosing = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: '上传素材' }).click()
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGP8z0AYMBGhhmFUEQOdgwAAz+ABFyTybdUAAAAASUVORK5CYII=', 'base64')
    await (await choosing).setFiles({ name: '本地参考.png', mimeType: 'image/png', buffer: png })
    const remove = panel.getByRole('button', { name: '移除 本地参考', exact: true })
    await remove.waitFor()
    assert.deepEqual((await request('/runtime')).runs, [])
    assert.deepEqual((await readCanvasChat(canvas.id, query)).turns, [])
    await remove.click()
    await remove.waitFor({ state: 'hidden' })
    const inspect = '只预览生成两版的参数，先不要制作'
    await send(inspect)
    await panel.getByText('答复 ' + inspect, { exact: true }).waitFor()
    assert.equal(await generation(), null)
    await send('生成一版')
    await panel.getByText('已授权生成版本数 1 · 已排队，等待提交', { exact: true }).waitFor()
    const authorization = await generation()
    assert.equal(authorization.card_id, 'target')
    assert.equal(authorization.requested_count, 1)
    assert.deepEqual(authorization.versions, [])
    assert.deepEqual((await request('/runtime')).runs, [])
    assert.equal(videoRequests.length, 0)
    const finalPrompt = canvas.project_id ? '窗边中景' : prompt
    if (canvas.project_id) {
      current.document.cards.find(card => card.id === 'target').prompt.segments[0].text = finalPrompt
      await save(current)
    }
    staged.push({ canvas, url, query, request, generation, prompt, finalPrompt, revision: (await request()).revision })
  }
  startWorker()
  for (const { canvas, url, query, request, generation, prompt, finalPrompt, revision } of staged) {
    await page.goto(url)
    await open()
    if (canvas.project_id) {
      const approve = panel.getByRole('button', { name: '批准按新输入生成' })
      await approve.waitFor()
      const change = (await generation()).changed_input
      assert.equal(change.before.text, prompt)
      assert.equal(change.after.text, finalPrompt)
      assert.equal(change.revision, revision)
      assert.deepEqual((await request('/runtime')).runs, [])
      assert.equal(videoRequests.length, 1)
      await approve.click()
    }
    await panel.getByText('已授权生成版本数 1 · 已生成', { exact: true }).waitFor({ timeout: 30_000 })
    await page.reload()
    await open()
    await panel.getByRole('button', { name: '查看运行', exact: true }).waitFor()
    const { versions } = await generation()
    assert.equal(versions.length, 1)
    assert.equal(versions[0].input_revision, revision)
    assert.deepEqual((await request('/runtime')).runs.map(run => run.id), [versions[0].run_id])
    const events = await fetch(canvasChatApi + '/' + canvas.id + '/events?follow=false' + query.replace('?', '&'))
    assert.ok(events.ok)
    const stream = await events.text()
    assert.ok(stream.includes('execution.succeeded') && stream.includes(versions[0].run_id))
    assert.equal(videoRequests.at(-1).prompt, finalPrompt)
    console.log(canvas.id, versions[0], finalPrompt)
  }
  assert.equal(videoRequests.length, 2)
}
