import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { checkLayouts } from './chapterOutlineLayouts.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const during = process.argv.find(arg => arg.startsWith('--during='))?.split('=')[1]
const deniedOnly = process.argv.includes('--denied')
const merged = process.argv.includes('--merged') || deniedOnly
const layouts = process.argv.includes('--layouts')
const port = merged ? 25673 : layouts ? 25650 : { outline: 25634, discard: 25635, raw: 25637, reason: 25638 }[during] ?? 25672
const linked = layouts || process.argv.includes('--linked')
const revised = (layouts ? '走廊尽头的灯忽明忽暗。'.repeat(35) : '') + '一束微光。\n灯亮了。'
const kept = '阿旧出场。灯亮。'
const raw = kept + '门开。'
const events = ['灯亮', '门开'].map(action => ({ start: raw.indexOf(action), excerpt: action, action,
  nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见', participants: [] }))
const assessments = [{ start: 0, impact: '无新增', reason: '仅介绍人物' }]
const items = ['谁开灯？', '谁开门？'].map((text, i) => ({ kind: '未决线索', text, events: [i + 1] }))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-outline-update-', port, apiPort: port + 3000,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [kept, '门开。'].map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [
      { unit: 1, name: '阿旧', excerpt: '阿旧', reason: '原文出现', attributes: { kind: 'person' } },
    ] }),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events, no_additions: [{ start: 0, excerpt: '阿旧出场。', reason: '无新增' }] }),
    CANVAS_BROWSER_OUTLINE: JSON.stringify({ summary: '灯亮了。', events: [linked ? 2 : 1], items, assessments }),
    CANVAS_BROWSER_OUTLINE_UPDATES: JSON.stringify(merged
      ? [{ summary: '灯亮门开。', events: [1, 2], items: [{ ...items[0], text: '是谁开灯开门？', events: [1, 2] }], assessments }]
      : [{ ...(linked && { summary: revised, events: [1] }), items: [{ ...items[0], text: '灯为何亮起？' }], assessments }]) },
})
async function exercise() {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '亮灯', raw })
  const path = studio + '/chapters/' + id
  const analyze = async (name, discard = false) => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    if (name === '生成大纲') await page.getByText('当前无法取得本次可用额度。').waitFor()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    if (discard) {
      for (let i = 0; i < 150; i++) {
        const status = (await send(api + '/api/v1/film/tasks/' + task + '/status')).status
        if (status === 'succeeded') return
        assert.ok(!['failed', 'cancelled'].includes(status), status)
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      assert.fail('formal task did not complete')
    } else await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
  }
  for (const name of ['仅内容分类', '仅全文身份', '分析剧情事实', '生成大纲']) await analyze(name)
  await button('编辑大纲').click()
  const wording = ['灯光乍现。', '开灯的人呢？', '门外是谁？']
  for (const [i, name] of ['大纲概述', '未决线索 1', '未决线索 2'].entries()) await page.getByLabel(name).fill(wording[i])
  await button('预览大纲').click()
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saved).ok())
  await page.goto(url)
  const find = q => send(studio + '/chapters?project_id=canvas-project&q=' + encodeURIComponent(q))
  const countCalls = async () => (await send(controls)).analysis_calls.length
  const before = await countCalls()
  if (deniedOnly) {
    const project = studio + '/projects/canvas-project'
    const snapshot = () => Promise.all([project, project + '/directing/chapters/' + id, path, path + '/history']
      .map(endpoint => send(endpoint)))
    const saved = await snapshot()
    await open()
    await button('故事理解').click()
    if (!await button('生成大纲').isVisible()) await button('分析设置').click()
    const subject = ['default', 'admin']
    await send(controls, { subject, denied_actions: ['execute'] })
    const denied = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button('生成大纲').click()
    assert.equal((await denied).status(), 403)
    await page.getByText(/无权生成本章大纲。请联系项目管理员/).first().waitFor()
    assert.equal(await countCalls(), before)
    assert.deepEqual(await snapshot(), saved)
    await send(controls, { subject, denied_actions: [] })
    await analyze('生成大纲')
    const [after, directing, current, history] = await snapshot()
    assert.equal(await countCalls(), before + 1)
    assert.deepEqual(after, saved[0])
    assert.deepEqual(directing, saved[1])
    assert.deepEqual(history, saved[3])
    assert.equal(current.summary, wording[0])
    return
  }
  if (merged) {
    await open()
    await button('故事理解').click()
    await analyze('生成大纲')
    await button('核对大纲更新').click()
    const review = page.getByRole('region', { name: '核对大纲更新' })
    for (const choice of ['保留当前', '采用建议']) {
      await review.getByRole('button', { name: choice }).click()
      await button('预览完整大纲').click()
      const text = await page.getByRole('region', { name: '完整大纲' }).innerText()
      for (const line of choice === '保留当前' ? wording : ['灯亮门开。', '是谁开灯开门？']) assert.ok(text.includes(line))
      await button('关闭预览').click()
    }
    await review.getByRole('button', { name: '自定义', exact: true }).click()
    await page.getByRole('region', { name: '完整大纲' }).getByLabel('未决线索 1').fill('谁点灯开门？')
    await button('应用到编辑稿').press('Enter')
    assert.equal((await send(path)).summary, wording[0])
    const save = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.ok((await save).ok())
    const current = await send(path)
    assert.equal(current.summary, '灯亮门开。')
    assert.deepEqual(current.understanding.outline.items.map(item => item.text), ['谁点灯开门？'])
    assert.equal(await countCalls(), before + 1)
    console.log('merged outline passed')
    return
  }
  const changed = await send(path, { raw_text: kept }, 'PATCH')
  assert.ok(changed.understanding.outline.items[1].needs_review)
  assert.equal((await send(path)).summary, linked ? '' : wording[0])
  assert.equal((await find('灯光乍现')).pagination.total, linked ? 0 : 1)
  assert.equal(await countCalls(), before)
  await open()
  await button('故事理解').click()
  await page.getByText('依据已变化，待核对', { exact: true }).first().waitFor()
  assert.equal(await page.getByText('沿用已有依据', { exact: true }).count(), linked ? 1 : 2)
  if (during) {
    await send(controls, { pause_worker: true })
    const calls = (await send(controls)).analysis_calls.length
    const history = path + '/history'
    const directing = studio + '/projects/canvas-project/directing/chapters/' + id
    const records = await send(history)
    const downstream = await send(directing)
    const finished = analyze('生成大纲', during === 'discard')
    await button('取消分析').waitFor()
    let field
    if (during === 'outline') {
      await button('编辑大纲').click()
      field = page.getByRole('textbox', { name: '大纲概述' })
    } else if (during === 'reason') {
      await button('剧情事实').click()
      await page.getByText('处理事件', { exact: true }).first().click()
      field = page.getByLabel('决定理由').first()
    } else field = page.getByRole('textbox', { name: '章节原文', exact: true })
    const input = (await field.inputValue()) + '等他回来。'
    await field.fill(input)
    if (during === 'discard') {
      await button('放弃草稿').click()
      await button('放弃修改并继续').click()
      await field.waitFor({ state: 'hidden' })
      await send(controls, { pause_worker: false })
      await finished
      await open()
      assert.equal(await field.inputValue(), kept)
      await button('故事理解').click()
      await page.getByText(/更新建议.*灯为何亮起/).waitFor()
      assert.equal(await button('放弃草稿').count(), 0)
      console.log('discarded local input before formal outline returned')
      return
    }
    await send(controls, { pause_worker: false })
    await finished
    assert.equal(await field.inputValue(), input)
    assert.ok(await field.evaluate(element => document.activeElement === element))
    if (during === 'outline') {
      const position = await field.evaluate(element => [element.selectionStart, element.selectionEnd])
      await button('剧情事实').click()
      await page.getByText('处理事件', { exact: true }).first().click()
      assert.deepEqual(await field.evaluate(element => [element.selectionStart, element.selectionEnd]), position)
      assert.equal(await field.inputValue(), input)
    }
    await button('查看旧分析').click({ timeout: 4000 })
    const dialog = page.getByRole('dialog', { name: '依据已变化，旧分析仅供查看' })
    for (const text of ['发起依据', '当前输入', '返回大纲', input, '灯为何亮起？', wording[0]]) {
      assert.ok((await dialog.innerText()).includes(text), text)
    }
    await button('关闭旧分析').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await field.inputValue(), input)
    assert.equal((await send(controls)).analysis_calls.length, calls + 1)
    const fresh = await send(path)
    assert.equal(fresh.raw_text, kept)
    assert.equal(fresh.understanding.outline.summary, wording[0])
    assert.equal(fresh.understanding.outline.items[0].text, wording[1])
    assert.deepEqual(await send(history), records)
    assert.deepEqual(await send(directing), downstream)
    console.log('outline during', during, 'passed')
    return
  }
  await analyze('生成大纲')
  const payload = JSON.parse((await send(controls)).analysis_calls.at(-1))
  assert.deepEqual(payload.update, { summary: linked, items: [{ position: 2, kind: '未决线索' }] })
  const { outline } = (await send(path)).understanding
  assert.deepEqual([outline.summary, ...outline.items.map(row => row.text)], wording)
  await page.getByText(/更新建议.*灯为何亮起/).waitFor()
  const calls = (await send(controls)).analysis_calls.length
  if (layouts) {
    await page.goto(url)
    await checkLayouts(device, url, revised)
    await open()
    await button('故事理解').click()
  }
  const unchanged = async () => {
    assert.equal((await find('灯光乍现')).pagination.total, linked ? 0 : 1)
    assert.equal((await find('一束微光')).pagination.total, 0)
    assert.deepEqual((await send(path)).understanding.outline, outline)
    assert.equal((await send(controls)).analysis_calls.length, calls)
  }
  if (!linked) {
    await button('编辑大纲').click()
    await page.getByLabel('大纲概述').fill('一束微光。')
    await button('预览大纲').click()
  }
  await button('核对大纲更新').click({ timeout: 3000 })
  const review = page.getByRole('region', { name: '核对大纲更新' })
  if (linked) {
    await review.getByLabel('筛选大纲').fill('线索')
    await review.getByText('大纲概述、未决线索 2 · 未决定').waitFor()
  }
  for (const [name, value] of [['保留当前', wording[2]], ['采用建议', '灯为何亮起？'], ['自定义', '谁点亮了灯？']]) {
    await review.getByRole('button', { name, exact: true }).click()
    if (name === '自定义') {
      const field = review.getByLabel('自定义未决线索 2')
      await field.fill(value)
      await review.getByLabel('筛选大纲').fill('概述')
      await review.getByLabel('筛选大纲').clear()
      assert.equal(await field.inputValue(), value)
      await review.getByRole('button', { name: '暂缓核对', exact: true }).click()
      await review.getByRole('button', { name, exact: true }).click()
      assert.equal(await field.inputValue(), value)
    }
    await button('预览完整大纲').click()
    const preview = page.getByRole('region', { name: '完整大纲' })
    const overview = linked ? (name === '保留当前' ? wording[0] : revised) : '一束微光。'
    for (const text of [overview, wording[1], value]) assert.ok((await preview.innerText()).includes(text))
    await unchanged()
    if (name !== '自定义') await button('关闭预览').click()
  }
  await button('应用到编辑稿').press('Enter')
  assert.ok(await button('编辑大纲').evaluate(el => el === document.activeElement))
  await page.getByText('谁点亮了灯？', { exact: true }).waitFor()
  await unchanged()
  const receipt = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const result = (await send(path)).understanding.outline
  assert.equal(result.summary, linked ? revised : '一束微光。')
  assert.deepEqual(result.items[1], { ...outline.items[1].proposal, text: '谁点亮了灯？', manual: true })
  assert.equal((await find('一束微光')).items[0].id, id)
  assert.equal((await find('灯光乍现')).pagination.total, 0)
  assert.equal((await send(controls)).analysis_calls.length, calls)
  if (layouts) {
    await page.close()
    return checkLayouts(device, url, revised, true)
  }
  const input = page.getByRole('textbox', { name: '章节原文', exact: true })
  const newText = '阿旧出场。灯灭。'
  await input.fill(newText)
  await page.getByText(/已暂存到本浏览器/).waitFor()
  assert.equal((await send(path)).raw_text, kept)
  assert.equal((await find('一束微光')).items[0].summary, result.summary)
  const committed = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await committed).ok())
  const stale = await send(path)
  assert.equal(stale.raw_text, newText)
  assert.equal(stale.summary, '')
  assert.equal(stale.understanding.outline.summary, result.summary)
  assert.ok(stale.understanding.outline.needs_review)
  assert.equal((await find('一束微光')).pagination.total, 0)
  const list = await send(studio + '/chapters?project_id=canvas-project')
  assert.equal(list.items.find(row => row.id === id).summary, '')
  assert.equal(await countCalls(), calls)
  console.log('outline update passed')
}

try {
  await exercise()
} finally {
  await cleanup()
}
