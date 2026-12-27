import assert from 'node:assert/strict'

export async function checkLayouts({ device, send, list, plan, detail, output, narrow }) {
  const sizes = narrow ? [[390, 844], [375, 768], [767, 800], [768, 800], [683, 384]]
    : [[1024, 440], [1024, 768], [1366, 768], [1440, 900], [1920, 1080]]
  for (const [width, height] of sizes) for (const language of ['en-US', 'zh-CN']) for (const theme of ['solid', 'mist']) {
    const key = [width, height, language, theme].join('-')
    const page = await device({ viewport: { width, height }, hasTouch: narrow })
    page.setDefaultTimeout(12000)
    await page.addInitScript(({ theme, language }) => {
      localStorage.setItem('jellyfish_appearance', theme)
      localStorage.setItem('jellyfish_language', language)
    }, { theme, language })
    await page.goto(list)
    const button = name => page.getByRole('button', { name, exact: true })
    const use = target => narrow ? target.tap() : target.click()
    await use(button(plan.name))
    const scene = page.getByLabel(language === 'en-US' ? 'Work on scene 1' : '本次工作第 1 场')
    const editor = page.getByText(/Editing in this window|本窗口正在编辑/).first()
    await editor.waitFor()
    await use(scene)
    assert.ok(await scene.isChecked())
    const prior = await send(detail)
    console.log(key, narrow ? 'touch' : 'mouse + keyboard', plan.id, prior.revision, output)
    const t = (zh, en) => language === 'en-US' ? en : zh
    const text = (zh, en) => page.getByText(t(zh, en), { exact: true })
    const press = (zh, en) => use(button(t(zh, en)))
    const capture = async step => {
      await page.screenshot({ path: output + '/' + key + '-' + step + '.png' })
      console.log(key, step)
    }
    assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
    await use(text('查看未交付成果', 'View undelivered work'))
    const progress = page.getByRole('region', { name: t('未交付成果', 'Undelivered work') })
    assert.match(await progress.innerText(), /仅设计|Design only/)
    await progress.getByText(/仅设计|Design only/).scrollIntoViewIfNeeded()
    await capture('design')
    // 延迟真实回执，确保结果到达时手改内容、焦点与选区均受保护。
    const ready = Promise.withResolvers()
    const release = Promise.withResolvers()
    await page.route('**/film/tasks/*/result', async route => {
      const response = await route.fetch()
      ready.resolve(true)
      await release.promise
      await route.fulfill({ response })
    }, { times: 1 })
    const video = page.getByLabel(t('视频提示词正文', 'Video prompt text')).first()
    const focused = el => el.evaluate(node => node === document.activeElement)
    const issue = page.getByText(/背影来源与正面特写不符/)
    try {
      await press('查看设计进度', 'View design progress')
      assert.ok(await Promise.race([ready.promise, issue.waitFor()]))
      await video.fill('保留手改与选区')
      await video.evaluate(node => node.setSelectionRange(2, 4))
    } finally { release.resolve() }
    await issue.waitFor()
    assert.ok(await focused(video))
    assert.equal(await video.inputValue(), '保留手改与选区')
    assert.deepEqual(await video.evaluate(node => [node.selectionStart, node.selectionEnd]), [2, 4])
    await press('取消编辑', 'Cancel editing')
    await issue.scrollIntoViewIfNeeded()
    await capture('issue')
    const locate = issue.getByRole('button', { name: t('定位制作位置', 'Go to production position') })
    await use(locate)
    assert.ok(await focused(page.getByLabel(t('图片提示词正文', 'Image prompt text'))))
    await press('返回定位处', 'Return to source')
    assert.ok(await focused(locate))
    const review = text('独立审查正文', 'Review prompt independently').first()
    await use(review)
    const authorize = button(t('授权审查单份', 'Authorize single review')).first()
    await authorize.click({ trial: true })
    await capture('authorization')
    await use(review)
    const rows = page.getByRole('region', { name: t('文字分镜', 'Written storyboard') }).getByRole('article')
    const shot = rows.filter({ hasText: '桌左' }).first()
    assert.match(await shot.innerText(), /对白末尾[\s\S]*林渡 · 桌左[\s\S]*林渡 · 桌右/)
    await use(shot.getByRole('button', { name: t('拆镜', 'Split shot'), exact: true }))
    const impact = page.getByRole('region', { name: t('制作成果对应', 'Production impact') })
    assert.match(await impact.innerText(), /0–7[\s\S]*7–12[\s\S]*翻窗背影/)
    await impact.scrollIntoViewIfNeeded()
    await capture('impact')
    await press('取消拆镜', 'Cancel split')
    const save = async target => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT'),
        use(target),
      ])
      assert.ok(response.ok(), await response.text())
      const saved = (await response.json()).data
      assert.deepEqual(await send(detail), saved)
      return saved
    }
    const moved = await save(rows.last().getByRole('button', { name: t('上移', 'Move up'), exact: true }))
    assert.deepEqual(moved.shots, [...prior.shots].reverse())
    await use(shot.getByRole('button', { name: t('直配视频', 'Plan video') }))
    const action = page.getByLabel(t('动作与运镜', 'Action and camera movement')).last()
    await action.fill('第三声后转身，带出走廊 · ' + key)
    if (width === 768) {
      await action.press('Tab')
      assert.ok(await focused(page.getByLabel(t('对白', 'Dialogue'), { exact: true }).last()))
      await page.keyboard.press('Shift+Tab')
      assert.ok(await focused(action))
    }
    await use(button(t('更换本段模型', 'Change segment model')).last())
    const picker = page.getByRole('dialog', { name: t('更换本段模型', 'Change segment model') })
    if (!narrow && height === 440) {
      await picker.waitFor()
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'hidden' })
      assert.equal(await action.inputValue(), '第三声后转身，带出走廊 · ' + key)
      await use(button(t('更换本段模型', 'Change segment model')).last())
    }
    const choice = picker.getByRole('button', { name: 'viduq2', exact: true })
    await choice.click({ trial: true })
    assert.equal(await choice.getAttribute('aria-pressed'), 'true')
    const close = picker.getByRole('button', { name: /Close|关闭/ }).first()
    await close.click({ trial: true })
    await capture('model')
    if (narrow) await use(close)
    else await close.press('Enter')
    await picker.waitFor({ state: 'hidden' })
    const updated = await save(button(t('保存视频安排', 'Save video plan')))
    assert.ok(updated.video_positions.at(-1).segment.action.endsWith(key))
    if (width === 768) assert.deepEqual(updated.video_positions[0], moved.video_positions[0])
    const before = await video.inputValue()
    const next = before.split('〔')[0] + '〔' + key + '〕' + '门外响起了脚步声。'.repeat(24) + '最终停稳'
    const reference = page.getByRole('checkbox', { name: /正面体态参考/ }).nth(1)
    const chosen = await reference.isChecked()
    await use(reference)
    assert.equal(await reference.isChecked(), !chosen)
    await video.fill(next)
    const comparison = shot.getByRole('group', { name: t('正文全文核对', 'Compare full prompts') })
    await comparison.scrollIntoViewIfNeeded()
    const body = await comparison.innerText()
    assert.ok(body.includes(before) && body.includes(next), body)
    assert.ok(await comparison.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
    await comparison.getByText(/最终停稳/).last().evaluate(node => node.scrollIntoView({ block: 'end' }))
    await capture('difference')
    const saved = await save(button(t('保存视频正文', 'Save video prompt')).first())
    const prompt = saved.position_prompts.find(p => p.text === next)
    assert.equal(prompt.references.some(r => r.purpose === '正面体态参考'), !chosen)
    const leave = async (draft = false) => {
      const [released] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith(plan.id + '/editor') && r.request().method() === 'POST' &&
          r.request().postDataJSON().action === 'release'),
        (async () => {
          await press('返回画布列表', 'Back to canvas list')
          if (draft) await press('放弃修改', 'Discard changes')
        })(),
      ])
      assert.ok(released.ok())
      await editor.waitFor({ state: 'hidden' })
      await button(plan.name).waitFor()
    }
    await leave()
    await use(button(plan.name))
    await editor.waitFor()
    assert.equal(await video.inputValue(), next)
    assert.equal(await reference.isChecked(), !chosen)
    assert.deepEqual(await send(detail), saved)
    await video.scrollIntoViewIfNeeded()
    await capture('reopened')
    console.log(key, saved.revision, saved.shots.map(s => s.id), prompt.position_id)
    await leave()
    if (width === 767) {
      await use(button(plan.name))
      await editor.waitFor()
      await use(shot.getByRole('button', { name: t('编辑镜头', 'Edit shot'), exact: true }))
      const intent = page.getByLabel(t('创作意图', 'Creative intent'), { exact: true })
      await intent.fill('确认暂存 · ' + key)
      await leave(true)
      await use(button(plan.name))
      await editor.waitFor()
      await press('恢复镜头输入', 'Restore shot input')
      assert.equal(await intent.inputValue(), '确认暂存 · ' + key)
      await intent.scrollIntoViewIfNeeded()
      await capture('restored')
      await use(page.getByRole('group', { name: t('编辑镜头', 'Edit shot') })
        .getByRole('button', { name: t('取消', 'Cancel'), exact: true }))
      assert.deepEqual(await send(detail), saved)
      await leave()
    }
    await page.context().close()
  }
}
