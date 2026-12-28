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
  page.setDefaultNavigationTimeout(60000)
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
  const baseline = await send(controls)
  const tasks = async () => (await send(api + '/api/v1/film/tasks')).items.map(task => task.id)
  const originalTasks = await tasks()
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
    await page.goto(url)
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: /清晨 · 编辑章节/ }) })
    await row.getByRole('button', { name: '画布', exact: true }).click()
    await page.getByRole('button', { name: '新建拍摄方案', exact: true }).waitFor()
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
      await page.getByText('本窗口正在编辑', { exact: true }).waitFor()
      await click('返回剧本')
      await page.getByRole('dialog', { name: '拍摄准备', exact: true }).waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: '查看画布', exact: true }).waitFor().catch(async error => {
        throw new Error((await page.locator('body').innerText()).slice(0, 700), { cause: error })
      })
    }
  }
  // 编辑剧本期间从另一入口放弃最后一套方案。独立画布不改变重读后的去向。
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const original = await send(detail)
  await click(plan.name)
  await page.getByText('保留清晨的空寂', { exact: true }).first().waitFor()
  await page.getByText('本窗口正在编辑', { exact: true }).waitFor()
  await click('返回画布列表')
  await page.getByRole('button', { name: plan.name, exact: true }).waitFor()
  assert.deepEqual(await send(detail), original)
  await page.goto(url + '&edit=' + id + '&panel=script')
  await page.getByRole('button', { name: '查看画布', exact: true }).waitFor()
  const { token } = await send(detail + '/discard-preview')
  await send(detail + '?token=' + encodeURIComponent(token), undefined, 'DELETE')
  assert.equal((await send(path)).has_shooting_plan, false)
  await click('查看画布')
  await page.getByRole('dialog', { name: '拍摄准备', exact: true }).waitFor()
  await click('返回剧本')
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  assert.equal((await send(path)).canvas_count, 2)
  const action = page.getByRole('textbox', { name: '动作', exact: true }).first()
  const patch = () => page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await action.fill('薄雾散去。')
  const ordinary = patch()
  await click('保存剧本')
  assert.ok((await ordinary).ok())
  await page.getByRole('button', { name: '进入拍摄准备', exact: true }).waitFor()
  assert.equal(await action.inputValue(), '薄雾散去。')
  assert.equal((await send(path)).structured_script.scenes[0].items[0].text, '薄雾散去。')

  await action.fill('清晨传来鸟鸣。')
  const advance = patch()
  await click('保存并进入拍摄准备')
  const receipt = await advance
  assert.ok(receipt.ok())
  await page.getByRole('dialog', { name: '拍摄准备', exact: true }).getByText('清晨传来鸟鸣。', { exact: true }).first().waitFor()
  assert.equal((await send(path)).basis_version, (await receipt.json()).data.basis_version)
  await click('返回剧本')

  // 他处先提交不同的正式稿，让服务器真实拒绝旧版本。
  await action.fill('本地保留的动作。')
  const latest = await send(path, { structured_script: { scenes, notes: '另一窗口已保存' } }, 'PATCH')
  const rejected = patch()
  await click('保存并进入拍摄准备')
  assert.equal((await rejected).status(), 409)
  await page.getByText('他处已更新 · 待核对', { exact: true }).waitFor()
  assert.equal(await action.inputValue(), '本地保留的动作。')
  assert.equal(await page.getByRole('dialog', { name: '拍摄准备', exact: true }).count(), 0)
  assert.equal((await send(path)).basis_version, latest.basis_version)
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  assert.equal((await send(path)).canvas_count, 2)
  assert.deepEqual(await tasks(), originalTasks)
  const after = await send(controls)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) {
    assert.deepEqual(after[key], baseline[key], key)
  }
  console.log('Chapter canvas shortcuts passed', id)
} finally { await cleanup() }
