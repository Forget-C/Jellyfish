import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

// 接管专项使用独立空库，避免下一场景重复初始化同一个 MySQL 库。
const scenarios = process.argv.includes('--takeover-only') ? ['有意留白'] : ['物主决定胜负', '有意留白', '关键缺失', '次要', '中断']
for (const scenario of scenarios) await checkOutline(scenario)

async function checkOutline(scenario) {
  const owner = scenario === '物主决定胜负'
  const critical = owner || scenario === '关键缺失'
  const interrupted = scenario === '中断'
  const detailed = scenario === '有意留白'
  const first = owner ? '阿旧递出眼镜，林渡接住' : detailed ? '陌生人戴着眼镜推门' : critical ? '阿旧遇到林渡' : '陌生人推门'
  const second = owner ? '谁是眼镜物主谁获胜' : critical ? '他拿走手机，胜负已分' : scenario === '有意留白' ? '来者身份暂不揭晓' : '那把椅子的颜色待查'
  const raw = first + '。' + second + '。'
  const start = first.length + 1
  const event = { start: 0, excerpt: first, action: owner ? '递出' : critical ? '遇到' : '推门', nature: '实际发生',
    layer: '现实', story_time: '待定', audience: '可见', participants: [] }
  const identities = (critical ? ['阿旧', '林渡'] : ['陌生人']).map(name => ({
    unit: 1, name, excerpt: name, reason: '原文出现', attributes: { kind: 'person' },
  }))
  if (detailed) {
    identities[0].excerpt = '陌生人戴着眼镜'
    identities[0].roles = [{ name: '访客', scope: '推门时', reason: '陌生来客', unit: 1, excerpt: first }]
    event.participants.push({ identity_id: 0, role: '主体', start: 0, excerpt: '陌生人',
      states: [{ value: '佩戴眼镜', change: 'observed', excerpt: '戴着眼镜', start: 3 }] })
  }
  const waits = [{ start, excerpt: second, need: owner ? '关系' : critical ? '行动' : '状态',
    anchor: { start, excerpt: second[0] },
    ...(critical && { clue: { candidates: [0, 1], reason: owner ? '物主不明' : '行动者不明', impact: '换人改变结局' } }) }]
  const items = scenario === '有意留白' ? [{ kind: '关键行动', text: '来者开门', events: [1] },
    { kind: '未决线索', text: '来者是谁？', events: [1] }] : []
  const summary = first + '。'
  const { api, studio, origin, device, browser, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-outline-', port: 25616, apiPort: 28616,
    env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
      CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
      ...(detailed && { CANVAS_BROWSER_REFERENCES: JSON.stringify([{ excerpt: '陌生人', occurrence: 1, role: '主体',
        targets: [0], role_index: 0, certainty: '已确定', reason: '原文出现', evidence: [first] }]) }),
      CANVAS_BROWSER_FACTS: JSON.stringify({ events: [event], waits }),
      CANVAS_BROWSER_OUTLINE: interrupted ? '{' : JSON.stringify({ summary, events: [1], items,
        assessments: critical ? [] : [{ start, impact: scenario, reason: scenario === '次要' ? '陈设颜色不影响行动' : '原文未揭晓身份' }] }) },
  })
  try {
    const page = await device()
    const controls = api + '/test/runtime-controls'
    const { send } = storyboardRequests(page, controls)
    const button = name => page.getByRole('button', { name, exact: true })
    const url = origin + '/projects/canvas-project?tab=chapters'
    const { id } = await enterUnderstanding({ page, url, index: 2, title: '匿名来访', raw })
    let factTask
    const analyze = async name => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      const task = (await response.json()).data.task_id
      if (name === '分析剧情事实') factTask = task
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      if (name === '生成大纲' && (critical || interrupted)) {
        assert.equal(result.status, 'failed', JSON.stringify(result))
        if (critical) assert.ok(result.error.includes(second), result.error)
        return
      }
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      return result.result
    }
    await analyze('仅内容分类')
    await button('故事身份').click()
    if (!await button('生成大纲').isVisible()) await button('分析设置').click()
    const rejected = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button('生成大纲').click()
    assert.equal((await rejected).status(), 422)
    assert.match(await (await rejected).text(), /全文身份/)
    await analyze('仅全文身份')
    if (detailed) await analyze('逐处指代')
    const facts = await analyze('分析剧情事实')
    if (detailed) assert.ok(facts.events?.[0]?.participants?.[0]?.role_id, JSON.stringify(facts))
    await button('剧情事实').click()
    await button('故事身份').click()
    assert.equal((await send(controls)).analysis_calls.length, detailed ? 4 : 3)
    await button('分析设置').click()
    assert.ok(await button('生成大纲').isVisible())
    const advice = page.getByRole('textbox', { name: '本次生成建议', exact: true })
    if (scenario === '次要') {
      await advice.fill('突出人物行动')
      assert.match(await page.locator('.ant-popover:visible').innerText(), /仅生成本章大纲/)
    }
    const result = await analyze('生成大纲')
    if (scenario === '次要') {
      if (!await advice.isVisible()) await button('分析设置').click()
      assert.equal(await advice.inputValue(), '')
    }
    const after = (await send(studio + '/chapters/' + id)).understanding
    assert.deepEqual(after.events, facts.events)
    assert.deepEqual(after.fact_waits, facts.fact_waits)
    if (critical || interrupted) assert.ok(!after.outline)
    else {
      const endpoint = studio + '/chapters/' + id
      const latest = await send(endpoint)
      const staleUndo = await page.request.patch(endpoint, { data: {
        request_id: crypto.randomUUID(), expected_basis_version: latest.basis_version, undo_fact_task_id: factTask,
      } })
      assert.equal(staleUndo.status(), 409)
      assert.deepEqual(await send(endpoint), latest)
      assert.equal(result.outline.summary, summary)
      assert.deepEqual(after.outline, result.outline)
      if (items.length) {
        assert.deepEqual(after.outline.items, items.map(item => ({ ...item, events: facts.events })))
        const directing = studio + '/projects/canvas-project/directing/chapters/' + id
        const source = await send(directing)
        const chapter = await send(studio + '/chapters/' + id)
        const writes = []
        page.on('request', request => {
          if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(request.url())
        })
        await button('编辑大纲').click()
        for (const [name, value] of [['大纲概述', '阿旧的眼镜被来者戴着。'], ['关键行动 1', '来者推门而入'], ['未决线索 2', '眼镜是谁的？']]) {
          await page.getByRole('textbox', { name, exact: true }).fill(value)
        }
        await button('预览大纲').click()
        assert.equal(await page.getByText('人工编辑', { exact: true }).count(), 3)
        await page.getByText('阿旧的眼镜被来者戴着。', { exact: true }).waitFor()
        await page.getByText('来者推门而入', { exact: true }).waitFor()
        const item = page.getByText('眼镜是谁的？', { exact: true }).locator('..')
        const input = page.getByRole('textbox', { name: '章节原文', exact: true })
        for (const [label, excerpt] of [['推门', first], ['陌生人', identities[0].excerpt], ['访客', first], ['佩戴眼镜', '戴着眼镜']]) {
          await item.getByRole('button', { name: label, exact: true }).click()
          assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), excerpt)
          await button('返回判断').click()
        }
        assert.deepEqual(writes, [])
        assert.deepEqual(await send(studio + '/chapters/' + id), chapter)
        const preparation = { notes: [{ id: 'door', text: '从门外反拍，镜片反光。' }] }
        const saved = await send(directing + '/shooting-explanations', {
          source_version: source.source_version, expected_version: 0, request_id: crypto.randomUUID(), preparation,
        }, 'PUT')
        assert.equal(saved.preparation.notes[0].text, preparation.notes[0].text)
        await page.getByText('阿旧的眼镜被来者戴着。', { exact: true }).waitFor()
      }
    }
    assert.deepEqual((await send(studio + '/chapters/' + id)).understanding, after)
    const calls = (await send(controls)).analysis_calls
    assert.equal(calls.length, detailed ? 5 : 4)
    const payload = JSON.parse(calls.at(-1))
    assert.deepEqual(payload.events, facts.events)
    assert.equal(payload.questions[0].waits.length, 1)
    if (critical) assert.equal(payload.questions[0].waits[0].clue.candidates.length, 2)
    if (detailed) {
      await button('剧情事实').click()
      await page.getByText('处理事件', { exact: true }).click()
      await page.getByLabel('决定理由').fill('核实来者是否推门')
      await page.reload()
      await button('故事理解').click()
      await page.getByText('阿旧的眼镜被来者戴着。', { exact: true }).waitFor()
      await page.getByText('未采用的决定理由', { exact: true }).click({ timeout: 3000 })
      await page.getByText('核实来者是否推门', { exact: true }).waitFor()
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.evaluate(() => {
        const write = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
          if (this === localStorage && key.startsWith('jellyfish:chapter:')) throw new DOMException('Full', 'QuotaExceededError')
          return write.call(this, key, value)
        }
      })
      await button('编辑大纲').click()
      await page.getByLabel('未决线索 2').fill('来者为何戴着眼镜？')
      await button('复制当前文字').click()
      await page.getByText('已复制当前文字').waitFor()
      const copied = await page.evaluate(() => navigator.clipboard.readText())
      for (const value of ['阿旧的眼镜被来者戴着。', '来者为何戴着眼镜？', '核实来者是否推门']) assert.ok(copied.includes(value), copied)
      await page.reload()
      await page.getByText('未采用的决定理由', { exact: true }).click()
      await button('清除此理由').click()
      const path = studio + '/chapters/' + id
      const history = () => send(path + '/history')
      const find = q => send(studio + '/chapters?project_id=canvas-project&q=' + encodeURIComponent(q))
      assert.equal((await find('阿旧的眼镜')).pagination.total, 0)
      assert.equal((await history()).length, 1)
      const response = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
      await button('保存').click()
      const saved = await response
      assert.ok(saved.ok(), await saved.text())
      const current = await send(path)
      assert.equal(current.summary, '阿旧的眼镜被来者戴着。')
      assert.equal((await find('阿旧的眼镜')).items[0].id, id)
      assert.equal(current.understanding.outline.summary, '阿旧的眼镜被来者戴着。')
      assert.equal(current.understanding.outline.items[1].text, '眼镜是谁的？')
      assert.deepEqual(current.understanding.events, facts.events)
      const records = await history()
      assert.equal(records.length, 2)
      assert.deepEqual(records[0].understanding, current.understanding)
      assert.equal(records[0].raw_text, raw)
      await send(path, saved.request().postDataJSON(), 'PATCH')
      await send(path, { request_id: crypto.randomUUID(), expected_basis_version: current.basis_version }, 'PATCH')
      assert.deepEqual(await history(), records)
      await button('编辑大纲').click()
      const clue = page.getByRole('textbox', { name: '未决线索 2', exact: true })
      const overview = page.getByRole('textbox', { name: '大纲概述', exact: true })
      await overview.fill('本机改词')
      await clue.fill('   ')
      const submit = async () => {
        const receipt = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
        await button('保存').click()
        return receipt
      }
      assert.equal((await submit()).status(), 422)
      assert.equal(await clue.inputValue(), '   ')
      assert.deepEqual(await history(), records)
      await button('核实保存结果').click()
      assert.equal((await find('本机改词')).pagination.total, 0)
      assert.equal((await find('阿旧的眼镜')).items[0].id, id)
      await overview.fill(current.summary)
      await clue.fill('来者向谁借了眼镜？')
      // 只延后发送请求，让作者在保存期间继续输入，响应由实际服务返回。
      const release = Promise.withResolvers()
      const started = page.waitForRequest(r => r.url().endsWith('/chapters/' + id) && r.method() === 'PATCH')
      await page.route('**/chapters/' + id, async route => {
        if (route.request().method() === 'PATCH') await release.promise
        await route.continue()
      })
      const saving = submit()
      const title = page.getByRole('textbox', { name: '章节名称', exact: true })
      try {
        await started
        await title.fill('提交后继续写')
      } finally {
        release.resolve()
      }
      assert.equal((await saving).status(), 200)
      await button('保存').waitFor()
      assert.equal(await title.inputValue(), '提交后继续写')
      const [latest, ...older] = await history()
      assert.deepEqual(older, records)
      assert.equal(latest.title, '匿名来访')
      assert.equal(latest.raw_text, raw)
      assert.equal(latest.understanding.outline.items[1].text, '来者向谁借了眼镜？')
      assert.equal(latest.understanding.outline.summary, current.understanding.outline.summary)
      const input = page.getByRole('textbox', { name: '章节原文', exact: true })
      await input.fill(raw + '另一句。')
      await input.fill(raw)
      await page.getByText('来者向谁借了眼镜？', { exact: true }).waitFor()
      assert.deepEqual(await history(), [latest, ...older])
      await page.goto(url)
      const search = page.getByRole('searchbox', { name: '搜索章节' })
      await search.fill('阿旧的眼镜')
      const row = page.getByRole('row').filter({ has: button(/匿名来访 · 编辑章节/) })
      await row.waitFor()
      assert.match(await row.innerText(), /大纲概述.*阿旧的眼镜/)
      assert.equal(await row.locator('.chapter-table-preview').innerText(), raw)
      assert.equal((await find('暂不揭晓')).pagination.total, 0)
      const original = latest.understanding.outline
      const revised = await send(path, { outline_edit: {
        original, summary: '镜片反映门外人影。', items: original.items.map(item => item.text),
      } }, 'PATCH')
      assert.equal(revised.summary, '镜片反映门外人影。')
      assert.equal((await find('阿旧的眼镜')).pagination.total, 0)
      assert.equal((await send(path)).summary, revised.summary)
      await search.fill('门外人影')
      await row.getByText(/镜片反映门外人影/).waitFor()
      await search.clear()
      await checkHistory({ fresh: await device(), url, path, studio, id, send, history, find, current, revised, records, raw, controls })
      await checkConcurrentOutline({ browser, device, url, path, send, current, raw })
      const moved = await send(path, { raw_text: '\n' + raw }, 'PATCH')
      assert.equal(moved.understanding.outline.events[0].start, 1)
      const changed = await send(path, { raw_text: raw.replace('推门', '敲门') }, 'PATCH')
      assert.equal(changed.understanding.outline.summary, current.summary)
      assert.ok(changed.understanding.outline.items[1].needs_review)
      const fresh = await device()
      await fresh.goto(url)
      await fresh.getByRole('button', { name: /匿名来访 · 编辑章节/ }).click()
      assert.equal(await fresh.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), changed.raw_text)
      await fresh.getByRole('button', { name: '故事理解', exact: true }).click()
      await fresh.getByText('依据已变化，待核对', { exact: true }).first().waitFor()
    }
    console.log(scenario, 'passed')
  } finally {
    await cleanup()
  }
}

async function checkHistory({ fresh, url, path, studio, id, send, history, find, current, revised, records, raw, controls }) {
  const beforeRestore = await history()
  const project = studio + '/projects/canvas-project'
  const directing = project + '/directing/chapters/' + id
  const { source_version } = await send(directing)
  const shooting = directing + '/shooting-explanations?source_version=' + encodeURIComponent(source_version)
  const preparation = await send(shooting)
  assert.equal(preparation.preparation.notes[0].text, '从门外反拍，镜片反光。')
  const projectBefore = await send(project)
  await fresh.goto(url)
  const action = name => fresh.getByRole('button', { name, exact: true })
  const field = name => fresh.getByRole('textbox', { name, exact: true })
  await action(/匿名来访 · 编辑章节/).click()
  await action('故事理解').click()
  const compare = async () => {
    await action('版本历史').click()
    await action(new RegExp('比较记录 #' + records[0].id + ' ·')).click()
  }
  await compare()
  assert.deepEqual(JSON.parse(await field('记录 · 原文理解').inputValue()), current.understanding)
  await field('记录 · 章节原文').focus()
  await fresh.keyboard.press('ControlOrMeta+a')
  await fresh.keyboard.press('ControlOrMeta+c')
  await action('取消恢复').click()
  await field('章节原文').fill('临时编辑')
  await field('章节原文').focus()
  await fresh.keyboard.press('ControlOrMeta+a')
  await fresh.keyboard.press('ControlOrMeta+v')
  assert.equal(await field('章节原文').inputValue(), raw)
  await fresh.getByText('来者向谁借了眼镜？', { exact: true }).waitFor()
  await action('编辑大纲').click()
  await field('大纲概述').fill('仅本机的改写')
  await fresh.reload()
  await action('故事理解').click()
  await fresh.getByText('仅本机的改写', { exact: true }).waitFor()
  await compare()
  const local = JSON.parse(await field('当前 · 原文理解').inputValue())
  assert.equal(local.outline.summary, '仅本机的改写')
  assert.equal(local.outline.items[1].text, '来者向谁借了眼镜？')
  const checkSecond = async () => {
    assert.deepEqual(await history(), beforeRestore)
    assert.equal((await send(path)).summary, revised.summary)
    assert.equal((await find('阿旧的眼镜')).pagination.total, 0)
    assert.equal((await find('门外人影')).items[0].summary, revised.summary)
  }
  await checkSecond()
  const permissions = read_only => send(controls, { subject: ['default', 'admin'], read_only })
  await permissions(true)
  const denied = fresh.waitForResponse(r => r.url().includes('/history/' + records[0].id + '/draft?'))
  await action('放弃修改并恢复到草稿').click()
  assert.equal((await denied).status(), 403)
  await fresh.getByText('项目只读，可复制自己的输入。').waitFor()
  await permissions(false)
  await fresh.evaluate(() => window.dispatchEvent(new Event('focus')))
  await fresh.getByText('项目只读，可复制自己的输入。').waitFor({ state: 'hidden' })
  await checkSecond()
  const draft = fresh.waitForResponse(r => r.url().includes('/history/' + records[0].id + '/draft?'))
  await action('放弃修改并恢复到草稿').click()
  assert.equal((await draft).status(), 200)
  await fresh.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  await fresh.reload()
  assert.equal(await field('章节原文').inputValue(), raw)
  await action('故事理解').click()
  await fresh.getByText(current.summary, { exact: true }).waitFor()
  await fresh.getByText('眼镜是谁的？', { exact: true }).waitFor()
  await checkSecond()
  const restoring = fresh.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await action('保存').click()
  const restored = await restoring
  assert.ok(restored.ok(), await restored.text())
  const [record, ...retained] = await history()
  assert.deepEqual(retained, beforeRestore)
  assert.equal(record.restored_from, records[0].id)
  assert.deepEqual(record.understanding, current.understanding)
  assert.equal((await send(path)).summary, current.summary)
  assert.equal((await find('门外人影')).pagination.total, 0)
  assert.equal((await find('阿旧的眼镜')).items[0].summary, current.summary)
  await send(path, restored.request().postDataJSON(), 'PATCH')
  assert.deepEqual(await history(), [record, ...retained])
  assert.deepEqual(await send(project), projectBefore)
  assert.deepEqual(await send(shooting), preparation)
}

async function checkConcurrentOutline({ browser, device, url, path, send, current, raw }) {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const local = await context.newPage()
  const remote = await device()
  const action = (tab, name) => tab.getByRole('button', { name, exact: true })
  const edit = async (tab, summary, clue) => {
    await tab.goto(url)
    await action(tab, /匿名来访 · 编辑章节/).click()
    await action(tab, '故事理解').click()
    await action(tab, '编辑大纲').click()
    await tab.getByLabel('大纲概述', { exact: true }).fill(summary)
    await tab.getByLabel('未决线索 2').fill(clue)
  }
  const save = async (tab, status) => {
    const result = tab.waitForResponse(r => r.url().endsWith(new URL(path).pathname) && r.request().method() === 'PATCH')
    await action(tab, '保存').click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
  }
  await edit(local, '本机概述', '本机疑问')
  await edit(remote, '异端概述', '异端疑问')
  await remote.getByLabel('关键行动 1').fill('另一设备改过的行动')
  await save(remote, 200)
  await save(local, 409)
  await local.getByText('查看差异', { exact: true }).click()
  const outline = async name => JSON.parse(await local.getByRole('region', { name: '原文理解', exact: true })
    .getByRole('textbox', { name, exact: true }).textContent()).outline
  assert.equal((await outline('本地')).summary, '本机概述')
  assert.equal((await outline('本地')).items[1].text, '本机疑问')
  assert.equal((await outline('最新')).summary, '异端概述')
  assert.equal((await outline('最新')).items[1].text, '异端疑问')
  await action(local, '保留本地修改').click()
  await save(local, 200)
  const latest = await send(path)
  assert.equal(latest.raw_text, raw)
  assert.equal(latest.summary, '本机概述')
  assert.equal(latest.understanding.outline.items[0].text, '另一设备改过的行动')
  assert.equal(latest.understanding.outline.items[1].text, '本机疑问')
  // 另一份新建稿与本章使用同一浏览器存储，回执不得一起清除。
  const other = await context.newPage()
  await other.goto(url)
  await action(other, /新建章节/).click()
  await other.getByLabel('章节名称', { exact: true }).fill('独立未交稿')
  await other.getByRole('textbox', { name: '章节原文' }).fill('另一份原文')
  // 仅延迟发送，接管时查不到回执，接管后由真实服务完成旧请求。
  const next = await local.context().newPage()
  next.setDefaultTimeout(12000)
  await next.goto(local.url())
  await action(next, '接管编辑').waitFor()
  await local.getByLabel('大纲概述', { exact: true }).fill(current.summary)
  for (const [i, item] of current.understanding.outline.items.entries()) {
    await local.getByLabel(item.kind + ' ' + (i + 1)).fill(item.text)
  }
  const release = Promise.withResolvers()
  const started = local.waitForRequest(r => r.method() === 'PATCH')
  await local.route('**' + new URL(path).pathname, async route => {
    if (route.request().method() === 'PATCH') await release.promise
    await route.continue()
  })
  const pending = save(local, 200)
  const title = next.getByLabel('章节名称', { exact: true })
  try {
    await started
    await action(next, '接管编辑').click()
    await action(local, '接管编辑').waitFor()
    await action(next, '核实保存结果').waitFor()
    await title.fill('接管后继续写')
    assert.equal(await action(local, /^(核实保存结果|保存)$/).isEnabled(), false)
    assert.equal(await action(local, '放弃草稿').count(), 0)
    await local.getByText(current.summary, { exact: true }).first().waitFor()
  } finally {
    release.resolve()
  }
  await pending
  await next.reload()
  assert.equal(await title.inputValue(), '接管后继续写')
  assert.equal((await send(path)).summary, current.summary)
  await save(next, 200)
  assert.equal((await send(path)).title, '接管后继续写')
  await other.goto(url)
  await action(other, /新建章节/).click()
  await action(other, '续写 · 独立未交稿').click()
  assert.equal(await other.getByRole('textbox', { name: '章节原文' }).inputValue(), '另一份原文')
  await other.close()
  await send(path, { title: '匿名来访' }, 'PATCH')
}
