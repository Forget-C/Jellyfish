import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-repair-layout-', port: 5945, apiPort: 9945,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
console.log(output)
const sizes = [[375, 768], [683, 384], [1024, 440], [1920, 1080], [1440, 900], [1366, 768], [1024, 768], [390, 844], [767, 800], [768, 800]]
const results = {}
const bounds = new Map()
const page = await device({ reducedMotion: 'reduce', hasTouch: true })
page.setDefaultNavigationTimeout(60000)
const controls = api + '/test/runtime-controls'
const { send } = storyboardRequests(page, controls)
const button = name => page.getByRole('button', { name, exact: true })
let current
async function reachable(locator) {
  await locator.scrollIntoViewIfNeeded()
  assert.ok(await locator.evaluate(node => {
    const r = node.getBoundingClientRect()
    return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
      node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  }), current + ' ' + locator)
}
async function scan(stage, check) {
  for (const locale of ['en-US', 'zh-CN']) for (const theme of ['solid', 'mist']) {
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await page.reload()
    const en = locale === 'en-US'
    for (const [width, height] of sizes) {
      current = [locale, theme, width, height].join('-')
      await page.setViewportSize({ width, height })
      await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))))
      await check(en)
      assert.equal(await page.getByRole('alert').count(), 0, current)
      results[current] ??= []
      results[current].push(stage)
    }
    console.log(locale, theme, stage)
  }
}
try {
  await send(studio + '/chapters', { id: 'rain', project_id: 'canvas-project', title: '雨夜', index: 1,
    raw_text: '第1场｜雨夜。雨落。' + '镜头推向窗外。'.repeat(120) + '\n场记衔接说明：雨伞始终留在门口。' })
  const llm = api + '/api/v1/llm'
  const settings = await send(llm + '/model-settings')
  const tools = tool_results => send(llm + '/models/' + settings.default_text_model_id, {
    capability_profile: { tool_calling: true, tool_results },
  }, 'PATCH')
  await tools(false)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await restoreDivision(page, studio, 'rain')
  await button('智能划分').waitFor()
  const readerFor = en => page.getByRole('region', { name: en ? 'Full chapter source' : '完整章节原文' })
  await scan('disabled', async en => {
    const reason = button(en ? 'Tool results required' : '需工具结果回传')
    await reason.waitFor()
    await reachable(reason)
    const reader = readerFor(en)
    const list = page.getByRole('region', { name: en ? 'Scene list' : '场次列表' })
    const box = await reader.boundingBox()
    assert.ok(box && box.height > 100 && box.y + box.height <= page.viewportSize().height + 1, current)
    bounds.set(current, box)
    if (await list.isVisible()) assert.equal((await list.boundingBox()).y, box.y, current)
    assert.ok(await button(en ? 'AI scene division' : '智能划分').isDisabled())
  })
  await button('需工具结果回传').press('Enter')
  await page.getByRole('link', { name: '模型管理' }).waitFor()
  await tools(true)
  await button('重试').tap()
  await button('需工具结果回传').waitFor({ state: 'hidden' })
  await send(controls, { hold_division: true, division_failure: 'invalid' })
  await button('智能划分').tap()
  await button('划分中…').waitFor()
  await scan('progress', async en => {
    await reachable(button(en ? 'Dividing scenes…' : '划分中…'))
    assert.deepEqual(await readerFor(en).boundingBox(), bounds.get(current), current)
  })
  await send(controls, { hold_division: false })
  await button('重试划分').waitFor()
  await scan('failure', async en => {
    await reachable(button(en ? 'Retry division' : '重试划分'))
    assert.deepEqual(await readerFor(en).boundingBox(), bounds.get(current), current)
  })
  const raw_text = '甲组。她走到前门。'
  await send(studio + '/chapters', { id: 'door', project_id: 'canvas-project', title: '到达', index: 2, raw_text })
  const id = crypto.randomUUID()
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw_text))).toString('hex')
  const path = studio + '/chapters/door/storyboard-drafts/' + id + '?project_id=canvas-project'
  await send(path, { revision: 0, stage: 'configure', source_version, name: '门口取舍',
    scenes: [{ id: 'door', title: '门边', span: { start: 0, end: raw_text.length } }] }, 'PUT')
  await send(controls, { storyboard_review_release: 100, question_kind: 'conflict' })
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('row').filter({ hasText: '到达' }).getByRole('button', { name: '画布' }).click()
  await page.getByRole('region', { name: '创建中' }).getByText('门口取舍').click()
  await button('生成分镜（1 场）').click()
  await button('同意建议').waitFor()
  const opinion = '固定机位，保持视线。'.repeat(15)
  await scan('decision', async en => {
    const input = page.getByLabel(en ? 'Other feedback' : '其他意见')
    await input.waitFor()
    await reachable(input)
    const card = page.getByRole('region', { name: en ? 'Creative decision' : '创作取舍' })
    assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth + 1), current)
    await input.fill(opinion)
    await reachable(button(en ? 'Send feedback' : '提交意见'))
    await reachable(button(en ? 'Set aside' : '暂时搁置'))
    assert.ok(await input.evaluate(node => document.activeElement === node))
    await button(en ? 'Set aside' : '暂时搁置').tap()
    await button(en ? 'Resume answering' : '继续答复').press('Enter')
    assert.equal(await input.inputValue(), opinion)
    await page.screenshot({ path: join(output, current + '-decision.jpg'), quality: 72, animations: 'disabled' })
  })
  assert.ok((await send(path)).runs[0].question)
  await page.reload()
  assert.equal(await page.getByLabel('其他意见').inputValue(), opinion)
  await button('提交意见').tap()
  await button('确认本场警告').waitFor()
  await page.reload()
  await button('确认本场警告').waitFor()
  assert.ok(!(await send(path)).runs[0].question)
  await scan('activity', async en => {
    const toggle = page.getByText(en ? 'Activity' : '处理记录', { exact: true })
    await toggle.press('Enter')
    const record = page.getByRole('region', { name: en ? 'Scene activity' : '本场处理记录' })
    await record.waitFor()
    assert.ok(await record.evaluate(node => node.scrollWidth <= node.clientWidth + 1), current)
    await toggle.tap()
    await reachable(button(en ? 'Confirm scene warnings' : '确认本场警告'))
  })
  assert.equal(Object.keys(results).length, 40)
  assert.deepEqual((await send(controls)).media_calls, [])
} catch (error) {
  console.error(current, await page.locator('body').innerText())
  await page.screenshot({ path: join(output, 'failure.png') })
  throw error
} finally {
  await writeFile(join(output, 'layouts.json'), JSON.stringify(results, null, 2))
  await cleanup()
}
