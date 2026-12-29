import assert from 'node:assert/strict'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function provider() {
  const requests = []
  let target
  const candidate = '平视院门，推门进屋，慢慢回望。'
  const assistant = await startAssistant(async (messages, turn) => {
    requests.push(JSON.stringify(messages))
    const count = turn.filter(item => item.role === 'tool').length
    if (count >= 2) return { role: 'assistant', content: '已准备回望初稿' }
    const name = count ? 'preview_canvas_changes' : 'read_canvas'
    const args = count ? { groups: [{ title: '回望改稿', changes: [{
      kind: 'edit_field', change: { card_id: target.id, target: { kind: 'model_prompt_segment',
        segment_id: target.prompt.segments[0].id, basis_ids: [] }, text: candidate },
    }] }] } : {}
    return { role: 'assistant', tool_calls: [{ id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } }] }
  })
  async function exercise(page, read) {
    const initial = await read()
    const [shot, mixed] = initial.document.cards.filter(card => card.type === 'direction.shot')
    const id = shot.productions[0].model_card_id
    const video = state => state.document.cards.find(card => card.id === id)
    const button = name => page.getByRole('button', { name, exact: true })
    const saved = async () => {
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      return read()
    }
    const menu = async name => {
      await button('提示词操作').click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    const open = id => page.locator('article[data-card-id="' + id + '"]').press('Enter')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.reload()
    await open(id)
    await button('按镜头编写').click()
    const design = page.getByRole('dialog', { name: '按设计编写' })
    await design.getByText('请补充制作位置的对应意图').waitFor({ timeout: 3000 })
    assert.equal(await button('填入正文').count(), 0)
    await design.getByRole('button', { name: /Close|关闭/ }).click()
    assert.equal(requests.length, 0)
    assert.deepEqual(await read(), initial)
    await open(shot.id)
    await page.getByRole('region', { name: '制作位置' }).getByRole('button', { name: /整镜视频/ }).click()
    for (const [name, text] of [['起始状态', '站在院门'], ['结束状态', '进屋'], ['对应意图', '推门']])
      await page.getByRole('textbox', { name, exact: true }).fill(text)
    await closeCanvasDetails(page)
    await saved()
    await open(id)
    await button('按镜头编写').click()
    await button('填入正文').click()
    const drafted = await saved()
    console.log('按设计编写', drafted.revision, video(drafted).prompt.segments)
    assert.deepEqual(video(drafted).prompt.segments.map(segment => segment.text),
      ['起始状态：站在院门\n对应意图：推门\n摄影：平视\n结束状态：进屋'])
    assert.equal(requests.length, 0)
    await menu('编辑提示词')
    await page.getByText(/修改主体提示词可能改变分镜表达/).waitFor()
    await button('继续编辑').click()
    const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
    const manual = '平视院门，推门进屋。'
    await page.getByRole('dialog', { name: '编辑提示词' }).waitFor({ state: 'hidden' })
    await editor.selectText()
    await page.keyboard.insertText(manual)
    assert.equal(await editor.textContent(), manual)
    await button('保存修改').click()
    target = video(await saved())
    assert.equal(target.prompt.segments[0].text, manual)
    await menu('智能编写')
    await page.getByRole('textbox', { name: '本次生成建议' }).fill('补回望动作')
    assert.equal(requests.length, 0)
    await button('开始编写').click()
    const panel = page.getByRole('complementary', { name: '画布助手' })
    const comparison = panel.getByRole('region', { name: '正文差异' })
    await comparison.waitFor()
    for (const text of [manual, candidate]) assert.ok((await comparison.textContent()).includes(text))
    assert.equal(await editor.textContent(), manual)
    assert.equal(requests.length, 3)
    for (const text of ['补回望动作', manual, '站在院门', 'story-video-model'])
      assert.ok(requests.join('').includes(text), text)
    assert.doesNotMatch(requests.join(''), /黑场。|雨中仓库|门外雨声/)
    await panel.getByRole('button', { name: '同意', exact: true }).click()
    await editor.filter({ hasText: candidate }).waitFor()
    const final = await saved()
    assert.deepEqual(video(final).config, video(initial).config)
    assert.equal(video(final).model_id, video(initial).model_id)
    assert.deepEqual(video(final).prompt.segments.map(segment => segment.text), [candidate])
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    for (const [action, expected] of [['撤销操作', manual], ['重做操作', candidate]]) {
      await button(action).click()
      const current = video(await saved())
      assert.equal(current.prompt.segments[0].text, expected)
      assert.deepEqual(current.config, target.config)
    }
    const redone = await read()
    assert.deepEqual(redone.document, final.document)
    for (const old of initial.document.cards) {
      if (old.id !== id && old.id !== shot.id)
        assert.deepEqual(redone.document.cards.find(card => card.id === old.id), old)
    }
    await page.reload()
    await open(mixed.id)
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '编写提示词', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '选择编写目标' })
    for (const link of mixed.productions) await dialog.getByRole('button', { name: new RegExp(link.model_card_id.slice(0, 8)) }).waitFor()
    const image = mixed.productions.find(link => link.role === 'image')
    await dialog.getByRole('button', { name: new RegExp(image.model_card_id.slice(0, 8)) }).click()
    const original = initial.document.cards.find(card => card.id === image.model_card_id)
    await editor.filter({ hasText: original.prompt.segments[0].text }).waitFor()
    assert.deepEqual(await read(), redone)
    assert.equal(requests.length, 3)
    console.log('编写通过', id, drafted.revision, final.revision, redone.revision, requests.length)
  }
  return { ...assistant, exercise }
}
