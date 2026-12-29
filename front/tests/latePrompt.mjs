import assert from 'node:assert/strict'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

export async function provider() {
  let requests = 0
  let started = Promise.withResolvers()
  let release = Promise.withResolvers()
  let groups
  const assistant = await startAssistant(async (_, turn) => {
    requests++
    const count = turn.filter(m => m.role === 'tool').length
    if (count >= 2) {
      const preview = JSON.parse(turn.at(-1).content)
      started.resolve(preview)
      await release.promise
      return { role: 'assistant', content: '已准备改稿' }
    }
    const name = count ? 'preview_canvas_changes' : 'read_canvas'
    return { role: 'assistant', tool_calls: [{ id: name, type: 'function', index: 0,
      function: { name, arguments: JSON.stringify(count ? { groups } : {}) } }] }
  })
  async function exercise({ page, list, canvas, read, studio, query }) {
    const shot = canvas.document.cards.filter(c => c.type === 'direction.shot')[1]
    const video = shot.productions.find(p => p.position_id === 'front').model_card_id
    const image = shot.productions.find(p => p.role === 'image').model_card_id
    const path = studio + '/generation-canvases/' + canvas.id + query
    const session = studio + '/chat/sessions/canvas/' + canvas.id
    const card = (state, id) => state.document.cards.find(c => c.id === id)
    const group = (id, text, state = canvas) => ({ title: text, changes: [{ kind: 'edit_field', change: { card_id: id,
      target: { kind: 'model_prompt_segment', segment_id: card(state, id).prompt.segments[0].id, basis_ids: [] }, text } }] })
    const button = name => page.getByRole('button', { name, exact: true })
    const menu = async name => {
      await button('提示词操作').click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    const panel = page.getByRole('complementary', { name: '画布助手' })
    const approve = panel.getByRole('button', { name: '同意', exact: true })
    const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
    const manual = '侧身推门，停步。'
    groups = [group(video, '进门回望。')]
    await page.goto(list)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('a.chapter-canvas-open[href$="/canvases/' + canvas.id + '"]').click()
    const open = () => page.locator('article[data-card-id="' + video + '"]').press('Enter')
    await open()
    await menu('智能编写')
    const dialog = page.getByRole('dialog', { name: '智能编写' })
    await dialog.getByText('请核对整镜设计在本位置的适用范围').waitFor()
    assert.ok(await button('开始编写').isDisabled())
    await dialog.getByRole('button', { name: /取\s*消/ }).click()
    await button('打开画布助手').click()
    const request = async text => {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
      const preview = await Promise.race([started.promise, page.waitForTimeout(20000)])
      assert.deepEqual(preview?.proposal?.groups?.map(g => g.title), groups.map(g => g.title), JSON.stringify(preview?.issues))
      console.log('预演', requests, preview.preview_id, groups.map(g => g.title))
    }
    await request('只改前段视频进门抬手的完整提示词，补回望动作')
    const edit = async (text, first) => {
      await menu('编辑提示词')
      if (first) await button('继续编辑').click()
      await page.getByRole('dialog', { name: '编辑提示词' }).waitFor({ state: 'hidden' })
      await editor.selectText()
      await page.keyboard.insertText(text)
      assert.equal(await editor.textContent(), text)
      assert.equal(await button('预检运行').isEnabled(), false)
      await button('保存修改').click()
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      const saved = await read(path)
      assert.equal(card(saved, video).prompt.segments[0].text, text)
      return saved
    }
    const saved = await edit('缓步推门。', true)
    release.resolve()
    await panel.getByText('发起时正文', { exact: true }).waitFor()
    await page.reload()
    await button('打开画布助手').click()
    await panel.getByText('发起时正文', { exact: true }).waitFor()
    for (const text of ['进门抬手', '缓步推门。', '进门回望。']) assert.ok((await panel.textContent()).includes(text))
    assert.equal(await approve.count(), 0)
    const turn = (await read(session + '/snapshot')).history.turns.find(item => item.proposal)
    assert.equal(turn.proposal.state, 'superseded')
    const refused = await page.request.post(session + '/proposals/' + turn.request_id + query, {
      data: { action: 'approve', expected_revision: saved.revision, decision_id: crypto.randomUUID(),
        group_ids: [turn.proposal.groups[0].id] },
    })
    assert.equal(refused.status(), 409, await refused.text())
    assert.deepEqual(await read(path), saved)
    assert.equal(requests, 3)
    console.log('迟到手稿', canvas.id, video, saved.revision, refused.status())
    groups = [group(image, '院门中景'), group(image, '院门近景'), group(video, '推门远眺', saved)]
    started = Promise.withResolvers()
    release = Promise.withResolvers()
    // 先请求两张卡，再打开前段手改，避免助手仅收到当前选中卡。
    await request('给整张画布的院门远景图片提供两份改稿，缓步推门前段视频提供一份改稿')
    await open()
    const latest = await edit(manual, false)
    release.resolve()
    const choice = panel.getByRole('radio', { name: '院门近景' })
    await choice.waitFor()
    assert.equal(requests, 6)
    await panel.getByRole('radio', { name: '院门中景' }).waitFor()
    assert.ok(await approve.isDisabled())
    assert.deepEqual(await read(path), latest)
    await choice.check()
    await approve.click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
    const final = await read(path)
    assert.equal(card(final, image).prompt.segments[0].text, '院门近景')
    assert.deepEqual(card(final, video), card(latest, video))
    for (const old of canvas.document.cards) {
      if (old.id !== image && old.id !== video) assert.deepEqual(card(final, old.id), old)
    }
    console.log('保留手稿、独立采用', latest.revision, final.revision, image, manual)
    return manual
  }
  return { url: assistant.url, exercise, verify: () => assert.equal(requests, 6),
    close() { release.resolve(); assistant.close() } }
}
