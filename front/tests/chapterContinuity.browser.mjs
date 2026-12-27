import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const identities = ['林渡', '江涛'].map(name => ({
  name, unit: 1, excerpt: name === '林渡' ? '车间里林渡' : '码头上江涛', attributes: { kind: 'person' }, reason: '原文点名',
}))
const references = identities.flatMap(({ name, excerpt }, index) => [1, 2].map(occurrence => ({
  occurrence, excerpt: name, targets: [index], certainty: '已确定', role: '提及', reason: '同一人', evidence: [excerpt],
})))
const parts = [
  { excerpt: '车间里林渡拿到钥匙。', kind: 'action' },
  { excerpt: '码头上江涛右手受伤。', kind: 'action', boundary: '主要地点变化' },
  { excerpt: '林渡握着钥匙遇见右手带伤的江涛。', kind: 'action', boundary: '独立情境', continuity: [
    { source: 1, subject: '钥匙', excerpt: '林渡拿到钥匙', kind: '持有' },
    { source: 2, subject: '江涛', excerpt: '江涛右手受伤', kind: '伤势' },
  ] },
]
const source = rows => rows.map(row => row.excerpt).join('')
const flashback = [
  { excerpt: '现实中清晨，车间里林渡穿白衣，知道暗号，正伸手。', kind: 'action', layer: '现实' },
  { excerpt: '闪回，十年前码头上江涛右手受伤。', kind: 'action', layer: '闪回', boundary: '时间变化' },
  { excerpt: '回到现实，林渡继续伸手，江涛走来。', kind: 'action', layer: '现实', boundary: '时间变化', continuity: [
    { source: 1, subject: '车间', excerpt: '车间里林渡', kind: '空间位置' },
    { source: 1, subject: '林渡', excerpt: '林渡穿白衣', kind: '外观' },
    { source: 1, subject: '林渡', excerpt: '林渡穿白衣，知道暗号', kind: '认知' },
    { source: 1, subject: '林渡', excerpt: '林渡穿白衣，知道暗号，正伸手', kind: '未完动作' },
    { source: 1, subject: '清晨', excerpt: '清晨', kind: '时间' },
  ] },
]
const cause = [
  { excerpt: '车间里林渡看见大门开启。', kind: 'action', event: 1, event_excerpt: '大门开启', continuity: [
    { source: 2, subject: '按钮', excerpt: '按住按钮', kind: '必要条件' },
    { source: 3, subject: '钥匙', excerpt: '转动钥匙', kind: '必要条件' },
  ] },
  { excerpt: '原来只有码头上江涛按住按钮，', kind: 'action', boundary: '独立情境' },
  { excerpt: '同时林渡转动钥匙，', kind: 'action' },
  { excerpt: '才会让大门开启。', kind: 'note' },
  { excerpt: '江涛也看见同一次开门。', kind: 'action', event: 1, viewpoint: '江涛', boundary: '独立情境' },
]
const invalid = [...parts.slice(0, 2), { ...parts[2], excerpt: '随后林渡遇见江涛。', continuity: [
  { ...parts[2].continuity[0], kind: '前因' },
] }]
const misplaced = cause.map((part, i) => i === 3 ? { ...part, excerpt: '才会让警报响起。' } : part)
const sync = process.argv.includes('--sync')
const shooting = sync || process.argv.includes('--shooting')
const cases = sync ? { 状态: parts } : shooting ? { 插叙: flashback, 状态: parts, 共同条件: cause } : { 错误结果: misplaced, 错误因果: invalid, 共同条件: cause, 插叙: flashback, 状态: parts }
const plans = Object.fromEntries(Object.values(cases).map(rows => [source(rows), { parts: rows }]))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-continuity-', port: sync ? 16853 : 16725, apiPort: sync ? 17853 : 17725,
  env: { ...(shooting && { PORTRAIT_BROWSER_FIXTURE: '1' }), JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_SEMANTIC: JSON.stringify({ targeted: [{ index: 0, finding: '否定或条件变化' }] }),
    CANVAS_BROWSER_NOVEL: JSON.stringify(plans),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const viewport = page.viewportSize()
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const [title, rows] of Object.entries(cases)) {
    const raw = source(rows)
    const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw })
    const read = () => send(studio + '/chapters/' + id)
    await button('剧本').click()
    await button('生成剧本').click()
    for (const label of ['授权补查全文身份', '授权补查指代']) {
      await analyzeChapter(page, { id, api, send }, label)
    }
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.ok((await saving).ok())
    await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    const before = await read()
    await open()
    if (await button('生成剧本').count() === 0) await button('剧本').click()
    await button('生成剧本').click()
    await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
    if (rows === invalid || rows === misplaced) {
      const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
      await button('按原稿生成候选').click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(failed.status, 'failed')
      assert.match(failed.error, /因果/)
      assert.deepEqual(await read(), before)
      console.log('rejected', task)
      continue
    }
    const { script_candidate: candidate } = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    assert.deepEqual(await read(), before)
    await button('应用到本机稿').click()
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    if (shooting && (await read()).structured_script.identity_basis.status === 'pending') {
      await open()
      await page.getByText('核对正式剧本与当前原文的身份依据').click()
      const confirmed = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
      await button('按剧本留存依据确认身份').click()
      assert.ok((await confirmed).ok())
    }
    const saved = (await read()).structured_script
    const [first, second, third] = saved.scenes.map(s => s.items[0].id)
    console.log(title, id, candidate.conversion.task_id)
    const { continuity, links } = saved.conversion
    if (shooting) {
      const beforeView = await send(controls)
      const plans = studio + '/chapters/' + id + '/shooting-plans'
      await page.goto(url + '&canvases=' + id)
      await button('新建拍摄方案').click()
      const name = await page.getByRole('textbox', { name: '方案名称' }).inputValue()
      await page.getByRole('combobox', { name: '第 3 场拍摄顺序' }).selectOption('1')
      await page.getByText('方案已保存', { exact: true }).waitFor()
      const path = plans + '/' + (await send(plans))[0].id
      if (rows === flashback) {
        await button('编辑导演决定').click()
        await page.getByRole('combobox', { name: '决定范围' }).selectOption(third)
        await page.getByRole('textbox', { name: '决定内容' }).fill('人物情绪：林渡由紧张转为放松。窗外仍下雨。')
        await button('保存并采用').click()
        await button('编辑导演决定').waitFor()
      }
      const plan = await send(path)
      await button('返回画布列表').click()
      await page.setViewportSize({ width: 375, height: 812 })
      await button(name).click()
      await page.getByText('场记核对', { exact: true }).click({ timeout: 4000 })
      const record = page.getByRole('region', { name: '剧本承接' })
      const handoff = page.getByRole('region', { name: '分镜交接' })
      await page.getByLabel('拟交付第 3 场', { exact: true }).check()
      const text = await record.innerText()
      if (rows === parts) {
        assert.match(text, /第 1 场 · 1.*林渡拿到钥匙.*第 3 场 · 1.*林渡握着钥匙/)
        assert.match(text, /第 2 场 · 1.*江涛右手受伤.*第 3 场 · 1.*江涛/)
        assert.match(text, /物主未知.*使用者未知/)
        assert.equal(text.match(/实际表现 · 未知/g)?.length, 2)
      }
      if (rows === flashback) {
        assert.match(await handoff.innerText(), /第 1 场 · 1.*第 3 场 · 1.*不可拆分/)
        assert.doesNotMatch(await handoff.innerText(), /十年前|右手受伤/)
        await page.getByLabel('拟交付第 1 场', { exact: true }).check()
        assert.doesNotMatch(await handoff.innerText(), /请一同选择/)
        assert.doesNotMatch(text, /十年前|右手受伤/)
        assert.match(text, /导演决定 · 第 3 场 · 1 · 人物情绪：林渡由紧张转为放松。窗外仍下雨。/)
        assert.equal(text.match(/窗外仍下雨/g)?.length, 1)
        for (const kind of ['空间位置', '外观', '认知', '未完动作', '时间']) assert.ok(text.includes(kind + ' · '))
      }
      if (rows === cause) {
        assert.match(text, /第 2 场 · 1.*按住按钮.*第 1 场 · 1/)
        assert.match(text, /第 2 场 · 2.*转动钥匙.*第 1 场 · 1/)
        assert.match(text, /同一事件 · 2 次呈现.*大门开启.*第 1 场 · 1.*第 3 场 · 1/)
      }
      assert.equal(plan.shooting_order[0], saved.scenes[2].id)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
      const afterView = await send(controls)
      assert.deepEqual(afterView.analysis_calls, beforeView.analysis_calls)
      assert.deepEqual(afterView.media_calls, [])
      assert.deepEqual(await send(path), plan)
      if (rows === parts) {
        const choose = async (subject, value) => {
          const saving = page.waitForResponse(r => r.url().endsWith('/' + plan.id) && r.request().method() === 'PUT')
          await record.getByRole('combobox', { name: subject + '承接依据' }).selectOption(value, { timeout: 3000 })
          assert.ok((await saving).ok())
        }
        assert.equal(text.match(/已有依据，可继续/g)?.length, 2)
        await choose('钥匙', 'board')
        await record.getByText(/有效授权内可自动等待此场/).waitFor()
        assert.match(await record.innerText(), /已有依据，可继续/)
        assert.match(await handoff.innerText(), /第 1 场 · 1.*第 3 场 · 1.*缺少前场分镜/)
        await choose('江涛', 'board')
        await record.getByText(/多个必要前场未就绪/).first().waitFor()
        assert.doesNotMatch(await record.innerText(), /可自动等待此场/)
        await choose('江涛', 'look')
        await record.getByText(/缺少造型决定/).waitFor()
        assert.match(await handoff.innerText(), /第 2 场 · 1.*第 3 场 · 1.*缺少造型决定/)
        await choose('钥匙', 'footage')
        await record.getByText(/缺少指定前镜选用素材/).waitFor()
        assert.doesNotMatch(await record.innerText(), /可自动等待此场/)
        await record.getByText('记录实证或例外', { exact: true }).first().click()
        const shot = page.getByRole('dialog', { name: '记录实证或例外' })
        await shot.getByRole('textbox', { name: '指定前镜' }).fill('第一场镜头 2 落幅')
        await button('保存场记').click()
        await record.getByText(/第一场镜头 2 落幅/).waitFor()
        assert.match(await record.innerText(), /缺少指定前镜选用素材/)
        await choose('钥匙', 'script')
        await record.getByText('记录实证或例外', { exact: true }).first().click({ timeout: 3000 })
        const dialog = page.getByRole('dialog', { name: '记录实证或例外' })
        await dialog.getByRole('textbox', { name: '人工确认的实际表现' }).fill('回看样片 A，钥匙在左手')
        await dialog.getByRole('combobox', { name: '创作者处理' }).selectOption('carry')
        assert.ok(await button('保存场记').isDisabled())
        await dialog.getByRole('textbox', { name: '处理理由' }).fill('只在相遇动作沿用，方便转身')
        const response = page.waitForResponse(r => r.url().endsWith('/' + plan.id) && r.request().method() === 'PUT')
        await button('保存场记').click()
        const put = await response
        assert.ok(put.ok())
        await record.getByText(/只在相遇动作沿用/).waitFor()
        const result = await send(path)
        const notes = result.direction.continuity
        const key = notes.find(n => n.edge.subject === '钥匙')
        assert.equal(key.observation, '回看样片 A，钥匙在左手')
        for (const invalid of [[key, key], [{ ...key, reason: ' ' }], [{ ...key, observation: '' }],
          [{ ...key, edge: { ...key.edge, target: first } }]]) {
          const data = { ...put.request().postDataJSON(), revision: result.revision, direction: { ...result.direction, continuity: invalid } }
          assert.equal((await page.request.put(path, { data })).status(), 422)
        }
        assert.deepEqual(await send(path), result)
        await button('返回画布列表').click()
        await page.setViewportSize(viewport)
        await button(name).click()
        await page.getByText('场记核对', { exact: true }).click()
        await record.getByText(/只在相遇动作沿用/).waitFor()
        assert.doesNotMatch(await record.innerText(), /处理依据已变化/)
        for (const count of [3, 1]) {
          await page.getByRole('checkbox', { name: '本次工作第 ' + count + ' 场' }).check()
          assert.match(await record.innerText(), /回看样片 A，钥匙在左手/)
        }
        await button('编辑导演决定').click()
        await page.getByRole('combobox', { name: '决定范围' }).selectOption(third)
        await page.getByRole('textbox', { name: '决定内容' }).fill('右手接过钥匙')
        await button('保存并采用').click()
        await record.getByText(/处理依据已变化/).waitFor()
        assert.deepEqual((await send(controls)).analysis_calls, beforeView.analysis_calls)
        assert.deepEqual((await send(controls)).media_calls, [])
        if (sync) {
          await button('返回画布列表').click()
          await page.goto(url + '&edit=' + id + '&panel=script')
          await page.getByRole('textbox', { name: '动作', exact: true }).first().fill('车间里林渡放下钥匙。')
          const patch = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
          await button('保存').click()
          assert.ok((await patch).ok())
          const changed = await read()
          await page.goto(url + '&canvases=' + id)
          await button(name).click()
          await page.getByText('核对剧本差异', { exact: true }).click()
          await button('预览同步').click()
          const preview = page.getByRole('dialog', { name: '同步正式剧本' })
          assert.match(await preview.innerText({ timeout: 4000 }), /只在相遇动作沿用/)
          await button('确认整套同步').click()
          await preview.waitFor({ state: 'hidden' })
          const updated = await send(path)
          assert.deepEqual(updated.structured_script, changed.structured_script)
          assert.deepEqual(updated.direction.continuity, notes.filter(note => note.edge.subject === '江涛'))
          assert.ok(updated.sync_reviews.some(row => row.includes('只在相遇动作沿用')))
          assert.deepEqual((await send(controls)).analysis_calls, beforeView.analysis_calls)
          assert.deepEqual((await send(controls)).media_calls, [])
          continue
        }
      }
      assert.deepEqual((await read()).structured_script, saved)
      await button('返回画布列表').click()
      await page.setViewportSize(viewport)
      console.log(plan.id, text)
      continue
    }
    if (rows === flashback) {
      await page.goto(url + '&canvases=' + id)
      await button('新建拍摄方案').click()
      const preview = page.getByRole('dialog', { name: '拍摄准备', exact: true })
      await preview.getByText(/连续性.*空间位置/).waitFor()
      for (const edge of continuity) {
        const text = await preview.innerText()
        assert.ok(text.includes('连续性 · 第 1 场 · 1 · ' + edge.kind + ' · ' + edge.subject + ' · ' + edge.excerpt), text)
      }
      await button('返回画布列表').click()
      assert.deepEqual((await read()).structured_script, saved)
      assert.deepEqual(continuity.map(c => c.kind), ['空间位置', '外观', '认知', '未完动作', '时间'])
      assert.ok(continuity.every(c => c.source === first && c.target === third && raw.slice(c.start, c.end) === c.excerpt))
      continue
    }
    if (rows === cause) {
      assert.deepEqual(continuity.map(c => [c.kind, c.subject, c.source, c.target]), [
        ['必要条件', '按钮', second, first], ['必要条件', '钥匙', saved.scenes[1].items[1].id, first],
      ])
      assert.deepEqual(links.filter(l => l.field === 'event').map(l => [l.target, l.start]), [[first, 7], [third, 7]])
      await open()
      await page.getByRole('textbox', { name: '动作', exact: true }).first().fill('林渡不用转动钥匙也能开门。')
      await button(/核对清单/).click()
      await button(/^语义待查/).click()
      const { semantic_report: report } = await analyzeChapter(page, { id, api, send }, '授权定向核对')
      assert.ok(report.items[0].sources.some(s => s.excerpt === '按住按钮'))
      assert.ok(report.items[0].sources.some(s => s.excerpt === '转动钥匙'))
      await page.getByText(/否定或条件变化.*不用转动钥匙/).waitFor({ timeout: 3000 })
      assert.deepEqual((await read()).structured_script, saved)
      await page.getByRole('textbox', { name: '动作', exact: true }).first().fill(cause[0].excerpt)
      await button('删除本场').last().click()
      const dialog = page.getByRole('dialog', { name: '核对删场影响' })
      await dialog.getByText(/第 1 场.*仍有表达.*大门开启/).waitFor({ timeout: 3000 })
      await button('移出并记录主动删减').click()
      await button('保存').click()
      await page.getByText('当前正式剧本', { exact: true }).waitFor()
      const kept = (await read()).structured_script
      assert.equal(kept.scenes.length, 2)
      assert.deepEqual(kept.scenes[0], saved.scenes[0])
      assert.deepEqual(kept.scenes[1], saved.scenes[1])
      continue
    }
    assert.deepEqual(continuity, [
      { source: first, target: third, subject: '钥匙', excerpt: '林渡拿到钥匙', kind: '持有', start: 3, end: 9 },
      { source: second, target: third, subject: '江涛', excerpt: '江涛右手受伤', kind: '伤势', start: 13, end: 19 },
    ])
    await open()
    await button('查看动作出处').last().click()
    for (const label of ['第 1 场 · 持有 · 钥匙 · 林渡拿到钥匙', '第 2 场 · 伤势 · 江涛 · 江涛右手受伤']) {
      await page.getByText(label, { exact: true }).click({ timeout: 3000 })
      await button('查看动作出处').last().click()
    }
    await button('删除本场').first().click({ timeout: 3000 })
    const impact = page.getByRole('dialog', { name: '核对删场影响' })
    await impact.getByText('车间里林渡拿到钥匙。', { exact: true }).first().waitFor({ timeout: 3000 })
    await impact.getByText(/第 3 场.*持有.*钥匙/).waitFor({ timeout: 3000 })
    await impact.getByRole('button', { name: '取消删场' }).click()
    assert.equal(await button('删除本场').count(), 3)
    const requests = []
    page.on('request', request => { if (request.url().endsWith('/analysis/tasks')) requests.push(request.url()) })
    await button('删除本场').first().click()
    await button('移出本场').click()
    await page.getByText('唯一表达缺口', { exact: true }).first().waitFor({ timeout: 3000 })
    await button('查看动作出处').last().click()
    await button(/已移出.*持有.*林渡拿到钥匙/).click({ timeout: 3000 })
    await button('从原处查看剧本').click()
    await page.getByText(/已移出.*唯一表达缺口.*车间里林渡拿到钥匙/).waitFor({ timeout: 3000 })
    await button('保存').click()
    await page.getByText('请先核对删场缺口，再保存剧本。').first().waitFor({ timeout: 3000 })
    const missing = structuredClone(candidate)
    missing.scenes.shift()
    const patch = async structured_script => page.request.patch(studio + '/chapters/' + id, { data: {
      expected_basis_version: (await read()).basis_version, structured_script,
    } })
    assert.equal((await patch(missing)).status(), 422)
    assert.equal((await patch({ ...missing, conversion: null })).status(), 409)
    assert.deepEqual((await read()).structured_script, saved)
    await button('确认主动删减').click()
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    const updated = await read()
    assert.equal(updated.raw_text, raw)
    assert.deepEqual(updated.structured_script.scenes, saved.scenes.slice(1))
    assert.deepEqual(updated.structured_script.conversion, saved.conversion)
    assert.equal(updated.structured_script.removals[0].intentional, true)
    await open()
    await button('插入空场').click()
    await button('添加动作').last().click()
    await page.getByRole('textbox', { name: '动作', exact: true }).last().fill('镜头扫过屋顶。')
    await button('删除本场').last().click()
    await button('移出并记录主动删减').click()
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    const after = (await read()).structured_script
    assert.deepEqual(after.scenes, updated.structured_script.scenes)
    assert.equal(after.removals[1].scene.items[0].text, '镜头扫过屋顶。')
    assert.deepEqual(requests, [])
  }
} finally {
  await cleanup()
}
