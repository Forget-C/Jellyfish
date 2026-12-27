import assert from 'node:assert/strict'

export function* layoutCases() {
  const sizes = [[683, 384], [375, 768], [1024, 440], [390, 844], [767, 800],
    [768, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080]]
  for (const [width, height] of sizes) {
    for (const language of ['zh-CN', 'en-US']) {
      for (const theme of ['solid', 'dark']) {
        yield { width, height, language, theme, key: [width, height, language, theme].join('-') }
      }
    }
  }
}

// Verify keyboard focus and actual pointer hit testing in each scroll container.
async function reachable(target) {
  await target.waitFor()
  await target.focus()
  await target.scrollIntoViewIfNeeded()
  const ok = await target.evaluate(node => {
    const rect = node.getBoundingClientRect()
    return document.activeElement === node && node.scrollWidth <= node.clientWidth + 1 &&
      node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })
  assert.ok(ok, String(target))
}

async function openConversation(page, path, { language, theme }) {
  await page.evaluate(({ language, theme }) => {
    localStorage.setItem('jellyfish_language', language)
    localStorage.setItem('jellyfish_canvas_appearance', theme)
  }, { language, theme })
  const t = (zh, en) => language === 'zh-CN' ? zh : en
  const panel = page.getByRole('complementary', { name: t('画布助手', 'Canvas assistant') })
  const open = async () => {
    await page.goto(path)
    await page.getByRole('button', { name: t('打开画布助手', 'Open canvas assistant'), exact: true }).click()
    await panel.waitFor()
  }
  await open()
  return { panel, t, open }
}

export async function checkLayout({ page, view, path, choice, canvasUrl, replyGates, canvas, readCanvasChat, requests }) {
  const { width, height, key } = view
  console.log('Checking', key, canvas.id)
  await page.setViewportSize({ width, height })
  const { panel, t, open } = await openConversation(page, path, view)
  const button = name => panel.getByRole('button', { name, exact: true })
  const form = panel.getByRole('form', { name: t('创作问题', 'Creative question') })
  const option = form.getByRole('button', { name: choice })
  await option.waitFor()
  const waiting = await readCanvasChat(canvas.id)
  const sent = requests()
  await open()
  await reachable(option)
  assert.equal(requests(), sent)
  assert.deepEqual((await readCanvasChat(canvas.id)).pending_question, waiting.pending_question)
  await option.press('Enter')
  const approve = button(t('同意', 'Approve'))
  for (const n of [1, 2]) {
    await panel.getByText(t('第 ' + n + ' / 2 张', 'Card ' + n + ' of 2'), { exact: true }).waitFor()
    await reachable(approve)
    await approve.press('Enter')
  }
  const receipt = panel.getByRole('status', { name: t('画布执行结果', 'Canvas execution result') })
  const written = receipt.getByText(t('已写入 2 张', 'Applied to 2 cards'), { exact: true })
  await written.waitFor()
  const before = requests()
  await open()
  await written.waitFor()
  const details = receipt.getByText(t('查看详情', 'View details'), { exact: true })
  await reachable(details)
  await details.press('Enter')
  await receipt.getByText(/构图说明/).waitFor()
  await panel.getByRole('cell', { name: '中景' }).scrollIntoViewIfNeeded()
  const history = await readCanvasChat(canvas.id)
  assert.deepEqual(history.turns[0].proposal.groups.map(group => group.state), ['applied', 'applied'])
  const { document } = (await (await fetch(canvasUrl)).json()).data
  assert.equal(document.cards.find(card => card.id === 'parameter-shot').config.seconds, 3)
  assert.equal(document.cards.find(card => card.id === 'parameter-notes').text, '确认右侧构图')
  assert.equal(requests(), before)
  await attachments(page, panel, button, t)
  const input = panel.getByRole('textbox', { name: t('给画布助手发消息', 'Message the canvas assistant') })
  const text = '流式回归' + key
  await input.fill(text)
  await button(t('发送消息', 'Send message')).click()
  await panel.getByText('已到达的首段').waitFor()
  const stop = button(t('停止回复', 'Stop reply'))
  await reachable(stop)
  await stop.press('Enter')
  await panel.getByText(t('助手已停止', 'Assistant stopped'), { exact: true }).waitFor()
  replyGates.get(text)()
  assert.ok((await readCanvasChat(canvas.id)).turns.at(-1).stopped)
  console.log('Verified', key, canvas.id, waiting.pending_question.id, before - sent)
}

async function attachments(page, panel, button, t) {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGNkYPjPQAgwEVQxqmgAggAAzeIBF5UyoZcAAAAASUVORK5CYII=', 'base64')
  const upload = async (name, buffer) => {
    await button(t('添加素材或引用', 'Add media or canvas references')).press('Enter')
    const choosing = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: t('上传素材', 'Upload media') }).click()
    await (await choosing).setFiles({ name, mimeType: name.endsWith('.png') ? 'image/png' : 'text/plain', buffer })
  }
  const error = panel.getByText(t('参考素材上传失败，请选择图片或视频后重试', 'Upload failed. Choose an image or video and retry.'))
  await upload('note.txt', Buffer.from('note'))
  await error.waitFor()
  const remove = name => button(t('移除 ', 'Remove ') + name)
  for (const name of ['blue', 'second']) {
    await upload(name + '.png', png)
    await remove(name).waitFor()
  }
  await error.waitFor({ state: 'hidden' })
  for (const name of ['second', 'blue']) {
    await reachable(remove(name))
    await remove(name).press('Enter')
    await remove(name).waitFor({ state: 'hidden' })
  }
}

// Reuse one approved and stopped conversation for read-only checks across viewport changes.
export async function checkHistory(page, path, requests) {
  const before = requests()
  const writes = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/chat/') && request.method() !== 'GET') writes.push(request.url())
  })
  for (const language of ['zh-CN', 'en-US']) {
    for (const theme of ['solid', 'dark']) {
      const { panel, t } = await openConversation(page, path, { language, theme })
      const turn = panel.getByRole('article').filter({ hasText: '确认 2.5 秒设计时长并更新构图说明' })
      await panel.getByText(t('助手已停止', 'Assistant stopped'), { exact: true }).waitFor()
      await panel.getByRole('button', { name: t('调用详情', 'Call details') }).last().click()
      await panel.getByRole('listitem').filter({ hasText: 'stream-context' }).getByText('read_canvas', { exact: true }).waitFor()
      await turn.getByText(t('查看原提案和回执', 'View original proposal and receipts'), { exact: true }).click()
      const highlight = turn.getByRole('button', { name: t('查看影响范围', 'Show affected elements') })
      if (await highlight.isVisible()) await highlight.click()
      const targets = turn.getByRole('button', { name: /^(定位|Locate) / })
      await targets.nth(1).waitFor()
      assert.equal(await targets.count(), 2)
      for (const view of layoutCases()) {
        if (view.language !== language || view.theme !== theme) continue
        await page.setViewportSize({ width: view.width, height: view.height })
        const color = await panel.evaluate(node => getComputedStyle(node).backgroundColor)
        assert.equal(color, theme === 'dark' ? 'rgb(27, 27, 27)' : 'rgb(255, 255, 255)')
        for (const entry of [turn.getByRole('cell', { name: '中景' }), turn.locator('pre'), turn.getByText('淡出', { exact: true })]) {
          await entry.scrollIntoViewIfNeeded()
          assert.ok(await entry.evaluate(node => {
            const rect = node.getBoundingClientRect()
            return node.scrollWidth <= node.clientWidth + 1 &&
              node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
          }), view.key + ' ' + entry)
        }
        for (const [title, id] of [['Duration', 'parameter-shot'], ['Composition', 'parameter-notes']]) {
          const locate = targets.filter({ hasText: title })
          await reachable(locate)
          await locate.press('Enter')
          await page.waitForFunction(id => {
            const graph = document.querySelector('.generation-graph').getBoundingClientRect()
            const card = document.querySelector('[data-card-id="' + id + '"][data-assistant-highlight="true"]')
            if (!card) return false
            const rect = card.getBoundingClientRect()
            return rect.right > graph.left && rect.left < graph.right &&
              Math.abs(rect.top + rect.height / 2 - graph.top - graph.height / 2) < 2
          }, id)
        }
        assert.equal(requests(), before)
        assert.deepEqual(writes, [])
        console.log('Read', view.key, color, before, requests())
      }
    }
  }
}
