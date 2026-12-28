import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-shortcut-', port: 19302, apiPort: 18302,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [
    { id: 'yard', location: '空院', items: [{ id: 'mist', kind: 'action', text: '清晨，薄雾漫过空院。' }] },
    { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] },
  ]
  await send(path, { structured_script: { scenes } }, 'PATCH')
  const snapshot = async (count, canvases) => {
    const chapter = await send(path)
    assert.equal(chapter.canvas_count, canvases)
    assert.equal(chapter.undelivered_count, count)
    assert.equal(chapter.has_shooting_plan, count > 0)
    const plans = await send(path + '/shooting-plans')
    assert.equal(plans.length, count)
    await page.goto(url)
    await page.getByRole('row').filter({ hasText: '清晨' }).getByRole('button', { name: '画布', exact: true }).click()
    await click(count ? plans[0].name : '新建拍摄方案')
    await page.getByRole('dialog', { name: '拍摄准备', exact: true }).waitFor()
    await click('返回画布列表')
    assert.deepEqual(await send(path + '/shooting-plans'), plans)
    await page.goto(url)
    await click(/清晨 · 编辑章节/)
    if (!canvases) await click('剧本')
    await click(count ? '查看画布' : '进入拍摄准备')
    if (count) await page.getByRole('button', { name: plans[0].name, exact: true }).waitFor()
    else {
      await page.getByRole('dialog', { name: '拍摄准备', exact: true }).waitFor()
      if (canvases) {
        await click('返回剧本')
        await page.getByRole('textbox', { name: '动作', exact: true }).first().fill('清晨，薄雾散去。')
        const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
        await click('保存并进入拍摄准备')
        const receipt = await saving
        assert.ok(receipt.ok(), await receipt.text())
        await page.getByRole('dialog', { name: '拍摄准备', exact: true }).waitFor()
        assert.equal((await send(path)).structured_script.scenes[0].items[0].text, '清晨，薄雾散去。')
        assert.deepEqual(await send(path + '/shooting-plans'), [])
      }
    }
    return plans
  }
  for (const count of [0, 1]) {
    const before = await snapshot(count, count)
    await page.goto(url + '&canvases=' + id)
    await click('新建画布')
    await page.getByRole('menuitem', { name: '直接创建' }).click()
    await page.waitForURL(url => url.pathname.includes('/chapters/' + id + '/canvases/'))
    await click('返回章节画布')
    assert.deepEqual(await snapshot(count, count + 1), before)
    if (!count) {
      await click('编辑导演决定')
      await page.getByRole('textbox', { name: '决定内容' }).fill('保留清晨的空寂')
      await click('保存并采用')
      await page.getByText('已采用 · 导演阐述').waitFor()
    }
  }
  console.log('Chapter canvas shortcuts passed', id)
} finally { await cleanup() }
