import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-responsive-', port: 4828, apiPort: 8828,
  env: { CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device({ hasTouch: true, reducedMotion: 'reduce' })
page.setDefaultNavigationTimeout(60000)
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const text = '甲组。阿玉。乙组。窗。'
  const source_version = createHash('sha256').update(text).digest('hex')
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text,
    source_explanations: [{ id: 'rain', policy_version: 2, source_version, excerpt: '窗', start: 9, end: 10, text: '窗是旧木窗' }] })
  const desktopId = crypto.randomUUID()
  for (const draftId of [desktopId, id]) await send(path.replace(id, draftId) + query, { revision: 0, stage: 'configure', source_version,
    scenes: [{ id: 'a', title: '甲组' + 'LongSceneName'.repeat(6), span: { start: 0, end: 6 } },
      { id: 'b', title: '乙组', span: { start: 6, end: text.length } }] }, 'PUT')
  const save = async data => send(path + '/context' + query, { revision: (await read()).revision, scene_id: 'b', ...data }, 'PUT')
  await save({ note: '窗边停留', model_id: 'story-video-model', shooting_notes: [
    { id: 'chapter', text: '全程低机位' }, { id: 'window', text: '逆光', choice: 'delegate', scope: { start: 9, end: 10 } },
    { id: 'other', text: '全景', scope: { start: 0, end: 2 } }] })
  const cup = crypto.randomUUID()
  await save({ scope: 'object', object_id: cup, object_action: 'add', object_name: '杯子',
    object_kind: 'prop', choices: { [cup]: null } })
  const key = crypto.randomUUID()
  await save({ scope: 'object', object_id: key, object_action: 'add', object_name: '小玉',
    object_kind: 'character', object_description: '暗红外套', choices: { [key]: 'object-browser-character' },
    expected_images: { [key]: 'object-browser-image' } })
  const url = origin + '/projects/' + project + '?tab=chapters&canvases=costume&draft=' + id
  const button = name => page.getByRole('button', { name, exact: true })
  const drawer = page.getByRole('dialog', { name: /生成分镜/ })
  const snapshot = name => page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
  const scenes = drawer.getByRole('navigation', { name: '场次范围' })
  const desktop = await device({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await desktop.goto(url.replace(id, desktopId) + '&step=configure&scene=a')
  const tools = desktop.getByRole('toolbar', { name: '本场操作' })
  await tools.waitFor()
  const measure = async name => desktop.getByRole('button', { name, exact: true }).evaluate(el =>
    [el.offsetHeight, getComputedStyle(el).fontSize, getComputedStyle(el).paddingInlineStart])
  assert.deepEqual(await measure('原文与解释'), [28, '13px', '8px'])
  assert.deepEqual(await measure('拍摄准备'), [32, '13px', '12px'])
  assert.deepEqual(await measure('批量提取对象'), [24, '12px', '6px'])
  await desktop.getByRole('button', { name: '全场对象管理' }).click()
  await desktop.getByText('当前草稿暂无对象，请先提取或添加对象').waitFor()
  await desktop.getByRole('button', { name: '关闭', exact: true }).click()
  await desktop.getByRole('dialog', { name: /全场对象管理/ }).waitFor({ state: 'hidden' })
  await desktop.goto(url.replace(id, desktopId) + '&step=configure&scene=a')
  await tools.waitFor()
  const matrix = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [1024, 440], [390, 844], [375, 768]]
  for (const locale of ['zh-CN', 'en-US']) for (const theme of ['solid', 'gradient']) {
    await desktop.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await desktop.reload()
    const en = locale === 'en-US'
    const heading = desktop.getByRole('toolbar', { name: en ? 'Scene actions' : '本场操作' })
    await heading.waitFor()
    for (const [width, height] of matrix) {
      await desktop.setViewportSize({ width, height })
      await desktop.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const name = [locale, theme, width, height].join('-')
      await desktop.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
      assert.ok(await heading.getByText('1', { exact: true }).isVisible(), name)
      const frame = await heading.boundingBox()
      const boxes = await heading.getByRole('button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
      for (const box of boxes) {
        assert.ok(Math.abs(box.y + box.height / 2 - frame.y - frame.height / 2) <= 1, JSON.stringify({ box, frame, name }))
        assert.ok(box.x >= frame.x - 1 && box.right <= frame.x + frame.width + 1, JSON.stringify({ box, frame, name }))
      }
      const overflow = await desktop.getByRole('dialog').last().evaluate(node => [node, ...node.querySelectorAll('section, nav, button')]
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => [el.innerText.slice(0, 50), el.scrollWidth, el.clientWidth]))
      assert.deepEqual(overflow, [], name + JSON.stringify(overflow))
      if (!en && width <= 390) {
        await heading.getByRole('button', { name: '本场操作' }).press('Enter')
        await desktop.getByRole('menuitem', { name: '生成本场分镜' }).waitFor()
        await desktop.keyboard.press('Escape')
        await desktop.getByRole('menuitem', { name: '生成本场分镜' }).waitFor({ state: 'hidden' })
      }
    }
  }
  await desktop.close()
  // 与 1366 × 768 窗口 200% 缩放相同的 CSS 视口和设备像素比。
  const zoomed = await device({ viewport: { width: 683, height: 384 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
  await zoomed.goto(url.replace(id, desktopId) + '&step=configure&scene=a')
  const zoomTools = zoomed.getByRole('toolbar', { name: '本场操作' })
  await zoomTools.waitFor()
  assert.ok(await zoomTools.evaluate(el => el.scrollWidth <= el.clientWidth && devicePixelRatio === 2))
  await zoomed.getByRole('button', { name: '提取对象', exact: true }).last().scrollIntoViewIfNeeded()
  await zoomed.screenshot({ path: join(output, 'scaled-200.png'), animations: 'disabled' })
  await zoomed.close()
  const sizes = [[1440, 900], [1366, 768], [1024, 440], [768, 760], [767, 760], [390, 844], [375, 768]]
  const geometry = async (start, width, height) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await drawer.getByLabel('画布名称', { exact: true }).scrollIntoViewIfNeeded()
    const frame = await drawer.boundingBox()
    const top = await button('关闭').evaluate(node => {
      while (!node.contains(document.querySelector('input[aria-label="画布名称"]'))) node = node.parentElement
      return node.getBoundingClientRect().toJSON()
    })
    const content = await start.boundingBox()
    if (width >= 1024) assert.equal(top.height, 56)
    const notice = drawer.locator('.storyboard-division-notice:visible')
    const noticeHeight = start === reader && width < 768 ? width < 600 ? 44 : 28 : 0
    if (noticeHeight) assert.equal((await notice.boundingBox()).height, noticeHeight)
    assert.equal(content.y - top.bottom, 12 + noticeHeight)
    assert.equal(content.x - frame.x, width < 768 ? 16 : 20)
    assert.deepEqual(await drawer.evaluate(node => [node, ...node.querySelectorAll('section, nav')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => [el.className, el.scrollWidth, el.clientWidth])), [])
    if (width >= 768) {
      const right = await drawer.locator('.storyboard-progress > .app-workspace-scroll:visible, .storyboard-division-panel:visible').boundingBox()
      assert.equal(Math.round(right.x - content.x - content.width), 16)
      assert.equal(Math.round(frame.x + frame.width - right.x - right.width), 20)
    }
    assert.deepEqual(await drawer.evaluate((node, min) => [...node.querySelectorAll('button')]
      .filter(el => el.offsetHeight && el.offsetHeight < (el.closest('.storyboard-range-tools, .storyboard-range-flags') ? 24 : min)).map(el => el.innerText), width < 768 ? 36 : 32), [])
  }
  const reader = drawer.getByRole('region', { name: '完整章节原文' })
  await page.goto(origin + '/projects/' + project + '?tab=chapters')
  await restoreDivision(page, studio, 'costume')
  await drawer.getByText('还没有场次').waitFor()
  await geometry(reader, 1440, 900)
  await snapshot('empty')
  for (const theme of ['solid', 'gradient']) {
    await page.evaluate(value => localStorage.setItem('jellyfish_appearance', value), theme)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url + '&step=division&scene=b')
    await drawer.getByText('2 场 · 全部覆盖', { exact: true }).waitFor({ state: 'attached' })
    await reader.waitFor()
    for (const size of sizes) await geometry(reader, ...size)
    await reader.getByLabel('键盘／触屏选择').locator('xpath=ancestor::label').tap()
    const source = reader.getByLabel('键盘或触屏选择原文')
    await source.press('Home')
    await source.press('Shift+ArrowRight')
    await reader.getByText('已选 1 字').waitFor()
    await button('场次列表').tap()
    await snapshot('division-' + theme)
    await button('查看原文').tap()
    await reader.getByText('已选 1 字').waitFor()
    assert.deepEqual(await source.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, 1])
    await button('取消选区').tap()
    await button('1/3 场次划分').press('Enter')
    await page.getByRole('menuitem', { name: '拍摄准备' }).click()
    await scenes.waitFor()
    for (const size of sizes) {
      await geometry(scenes, ...size)
      const toolbar = drawer.getByRole('toolbar', { name: '本场操作' })
      await toolbar.waitFor()
      const frame = await toolbar.boundingBox()
      assert.ok(frame.height >= 48 && frame.height <= 52)
      assert.ok(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth))
      assert.equal(await drawer.getByRole('heading', { name: '场次原文' }).count(), 0)
      assert.ok((await drawer.getByRole('article').first().boundingBox()).y < size[1])
      const references = drawer.getByRole('region', { name: '对象参考', exact: true })
      const filter = await references.getByRole('button', { name: '筛选' }).boundingBox()
      const menu = await references.getByRole('button', { name: '更多操作', exact: true }).boundingBox()
      assert.ok(Math.abs(filter.y - menu.y) < 2, JSON.stringify({ size, filter, menu }))
      await button('原文与解释').click()
      const reader = drawer.getByRole('region', { name: '原文正文' })
      const explanations = drawer.getByRole('region', { name: '解释列表' })
      await reader.waitFor()
      const available = await reader.evaluate(el => el.closest('.storyboard-scene-overview').clientWidth)
      assert.equal(await explanations.isVisible(), available >= 760)
      if (available < 760) {
        await button('拍摄解释').tap()
        await explanations.waitFor()
        assert.ok(!await reader.isVisible())
        assert.ok(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth))
        await button('原文').press('Enter')
        await reader.waitFor()
      }
      await button('返回对象').click()
      assert.equal((await read()).runs.length, 0)
      if (size[0] === 1440) {
        await snapshot('desktop-' + theme)
        const batch = await button('批量提取对象').boundingBox()
        assert.equal(batch.height, 36)
        const all = await drawer.getByRole('checkbox', { name: '全选' }).boundingBox()
        assert.ok(Math.abs(batch.y + batch.height / 2 - all.y - all.height / 2) < 2)
      }
    }
    await snapshot('config-' + theme)
  }
  const scope = button('生成范围')
  await scope.tap()
  const checkbox = drawer.getByRole('checkbox', { name: /^甲组/ })
  await checkbox.tap()
  await drawer.getByText('已选 1/2').waitFor()
  const picker = drawer.getByRole('combobox', { name: '当前场次' })
  await picker.tap()
  await page.getByText(/^1 · 甲组/).last().tap()
  await drawer.getByRole('button', { name: /^查看场次 · 甲组/ }).and(page.locator('[aria-current=true]')).waitFor()
  assert.ok(!await checkbox.isChecked())
  await picker.tap()
  await page.getByText('2 · 乙组', { exact: true }).last().tap()
  await button('查看场次 · 乙组').and(page.locator('[aria-current=true]')).waitFor()
  assert.ok(!await checkbox.isChecked())
  await checkbox.tap()
  await drawer.getByText('已选 2/2').waitFor()
  await scope.tap()
  const card = button('查看小玉详情')
  if (!await card.isVisible()) await drawer.getByRole('navigation', { name: '本场对象分页' }).getByRole('button', { name: '下一页' }).tap()
  await card.scrollIntoViewIfNeeded()
  await snapshot('mobile-objects')
  await card.focus()
  const more = drawer.getByRole('region', { name: '对象参考', exact: true }).getByRole('button', { name: '更多操作', exact: true })
  await more.tap()
  await page.getByRole('menuitem', { name: '添加对象' }).waitFor()
  assert.equal(await page.getByRole('menuitem', { name: '跨场对象' }).count(), 0)
  await page.keyboard.press('Escape')
  const entry = button('全场对象管理')
  const all = scenes.getByRole('checkbox', { name: '全选', exact: true })
  await all.tap()
  await drawer.getByText('已选 0/2').waitFor()
  await entry.tap()
  await page.getByRole('heading', { name: /小玉.*乙组/ }).waitFor()
  await snapshot('mobile-all-objects')
  await button('返回').tap()
  await entry.and(page.locator(':focus')).waitFor({ timeout: 4000 })
  await drawer.getByText('已选 0/2').waitFor()
  await all.tap()
  await drawer.getByText('已选 2/2').waitFor()
  const before = await card.boundingBox()
  await card.tap()
  const detail = drawer.getByRole('region', { name: '对象详情' })
  const note = detail.getByLabel('本场描述')
  // 描述会自动保存，清空必填名使离开时确有未提交修改。
  await detail.getByLabel('本场名称', { exact: true }).fill('')
  await note.fill('深色外套')
  await entry.tap()
  await button('继续编辑').tap()
  assert.equal(await note.inputValue(), '深色外套')
  for (const [width, height] of [[683, 384], [1024, 440]]) {
    await page.setViewportSize({ width, height })
    await detail.getByRole('img', { name: '小玉已选参考图' }).tap({ timeout: 4000 })
    await page.locator('.ant-image-preview').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.ant-image-preview').waitFor({ state: 'hidden' })
    assert.equal(await note.inputValue(), '深色外套')
  }
  await page.setViewportSize({ width: 375, height: 768 })
  await snapshot('edit')
  await detail.getByLabel('移动到分组').press('Enter')
  await page.keyboard.press('Escape')
  await detail.getByRole('img', { name: '小玉已选参考图' }).tap()
  await page.locator('.ant-image-preview').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ant-image-preview').waitFor({ state: 'hidden' })
  assert.equal(await note.inputValue(), '深色外套')
  await button('返回对象列表').tap()
  await button('放弃修改').click()
  await card.and(page.locator(':focus')).waitFor()
  assert.deepEqual(await card.boundingBox(), before)
  const controls = api + '/test/runtime-controls'
  const control = async data => assert.ok((await page.request.post(controls, { data })).ok())
  await control({ storyboard_release: 10, storyboard_review_release: 0, storyboard_review_fail_on: 1 })
  await button('原文与解释').tap()
  await button('拍摄解释').tap()
  await button('编辑本场补充').tap()
  await page.getByLabel('本场补充', { exact: true }).fill('窗前静候')
  const generate = page.getByRole('menuitem', { name: '生成本场分镜' })
  await button('本场操作').tap()
  assert.ok(await generate.isDisabled())
  await page.keyboard.press('Escape')
  await generate.waitFor({ state: 'hidden' })
  await button('保存本场补充').tap()
  await page.getByText('窗前静候', { exact: true }).waitFor()
  await button('本场操作').tap()
  await generate.tap()
  const progress = drawer.locator('.storyboard-sidebar')
  const selector = drawer.getByRole('combobox', { name: '查看场次' })
  await selector.waitFor()
  const beforeRefresh = await progress.boundingBox()
  const poll = page.waitForResponse(res => res.request().method() === 'GET' && res.url().includes('/storyboard-drafts/') && !res.url().includes('/editor'))
  await control({ storyboard_review_release: 10 })
  await poll
  await button('重试本场').waitFor()
  assert.deepEqual(await progress.boundingBox(), beforeRefresh)
  await button('重试本场').scrollIntoViewIfNeeded()
  await snapshot('retry')
  await button('重试本场').tap()
  await drawer.getByText('镜头草案', { exact: true }).waitFor()
  for (const size of sizes) await geometry(progress, ...size)
  await progress.getByText(/已完成 · 1 镜 · 乙组/).waitFor()
  await drawer.getByText('生成依据', { exact: true }).click()
  const evidence = drawer.getByRole('region', { name: '任务受理依据' })
  await evidence.getByText('窗前静候').scrollIntoViewIfNeeded()
  await snapshot('evidence')
  await page.evaluate(() => localStorage.setItem('jellyfish_appearance', 'solid'))
  await page.reload()
  await selector.waitFor()
  for (const size of sizes) await geometry(progress, ...size)
  await geometry(progress, 1440, 900)
  await drawer.getByText('生成依据', { exact: true }).click()
  await evidence.getByText('窗前静候').scrollIntoViewIfNeeded()
  await snapshot('desktop-evidence')
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') })
  throw error
} finally {
  console.log(output)
  await cleanup()
}
