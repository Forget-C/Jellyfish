import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { analyzeChapter, enterUnderstanding } from './chapter-entry.mjs'
import { verifyScript } from './script-facts.mjs'

const lines = ['林渡把钥匙交给阿旧，阿旧接住了。', '江涛在院子里等。', '阿旧拿钥匙开门。']
const cuts = process.argv.includes('--cuts')
if (cuts) lines[2] = '此时，' + lines[2]
const raw = lines.join('')
const identities = ['林渡', '钥匙', '阿旧', '江涛'].map((name, i) => ({
  unit: 1, name, excerpt: ['林渡把', '把钥匙', '给阿旧', '江涛在'][i], attributes: { kind: i === 1 ? 'object' : 'person' }, reason: '直接出现',
}))
const references = identities.flatMap(({ name }, i) => Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
  excerpt: name, occurrence: n + 1, targets: [i], certainty: '已确定', role: '提及', reason: '原名', evidence: [identities[i].excerpt],
})))
const events = [{
  start: 0, excerpt: lines[0], action: '交给', nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  transfer: { giver: 0, item: 3, recipient: 7 }, outcome: { start: 10, excerpt: '阿旧接住了' },
  participants: identities.slice(0, 3).map(({ name }, identity_id) => ({
    start: raw.indexOf(name), excerpt: name, identity_id, role: ['递交者', '被递交物', '接收方'][identity_id],
  })),
}]
const parts = lines.map((excerpt, i) => ({
  excerpt, kind: 'action', ...(i && { boundary: '独立情境' }),
  ...(i === 2 && { continuity: [{ source: 1, subject: '钥匙', excerpt: '钥匙交给阿旧', kind: '持有' }] }),
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-recipient-', port: 16734, apiPort: 17734,
  env: { ...(process.env.CANVAS_BROWSER_DATABASE_URL && { CHAPTER_IDENTITY_TEST: '1' }),
    JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_REWRITE: JSON.stringify({ '': { changes: [
      { index: 0, text: '林渡递给江涛钥匙，江涛接住了。' },
      { index: 1, text: '江涛在院里等。' },
      { index: 2, text: '江涛用钥匙开门。' },
    ] } }),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: { parts } }) },
})
async function verifyRecipient() {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '交接', raw })
  const path = studio + '/chapters/' + id
  const analyze = name => analyzeChapter(page, { id, api, send }, name)
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await analyze('逐处指代')
  const result = await analyze('分析剧情事实')
  assert.ok(result.events[0]?.transfer)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await button('剧本').click()
  await button('生成剧本').click()
  await verifyScript(page, api, path, await send(path), send)
  const planPreview = process.argv.includes('--plan-preview')
  if (planPreview) {
    await open()
    const { checkPreparation } = await import('./script-handoff.mjs')
    await checkPreparation(page, send, path)
  }
  const list = url + '&canvases=' + id
  if (planPreview) {
    await page.goto(list)
    await button('新建拍摄方案').click()
    await page.getByRole('textbox', { name: '方案名称' }).fill('原交接')
    await page.getByText('方案已保存', { exact: true }).waitFor()
    await button('返回画布列表').click()
  }
  const before = await send(path)
  const original = before.structured_script
  const replacement = original.scenes[1].participants[0].identity_id
  const dialog = page.getByRole('dialog', { name: '接收人及关联差异' })
  const preview = async () => {
    await button('核对接收人').click({ timeout: 3000 })
    await dialog.getByLabel('新接收人').selectOption(replacement)
    const text = await dialog.innerText()
    assert.match(text, /钥匙 · 阿旧开始持有 → 江涛开始持有/)
    assert.match(text, /第 3 场.*持有.*钥匙/)
    assert.match(text, /江涛拿钥匙开门/)
    assert.doesNotMatch(text, /第 2 场/)
  }
  await open()
  const requests = []
  page.on('request', r => { if (r.url().endsWith('/analysis/tasks')) requests.push(r.url()) })
  if (cuts) {
    const actions = page.getByRole('textbox', { name: '动作', exact: true })
    const split = async (index, offset) => {
      await actions.nth(index).evaluate((el, n) => { el.focus(); el.setSelectionRange(n, n) }, offset)
      await button('按光标拆项').nth(index).click()
    }
    await split(0, 7)
    await actions.nth(1).fill('江涛，江涛接住了。')
    const response = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.equal((await response).status(), 422)
    assert.deepEqual(await send(path), before)
    await button('核实保存结果').click()
    await button('保存').waitFor()
    await preview()
    await button('保留后场交接未决').click()
    await split(3, 3)
    await button('从本项另起一场').last().click()
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 5000 })
    const waiting = await send(path)
    const saved = waiting.structured_script
    const tail = saved.scenes[3].items[0]
    assert.deepEqual(saved.recipient_edits[0].pending, [tail.id])
    assert.equal(tail.text, '阿旧拿钥匙开门。')
    assert.equal(saved.scenes[0].items[0].participant_ids.length, 2)
    assert.deepEqual(saved.conversion, original.conversion)
    for (const alter of [
      row => { row.recipient_edits[0].pending = [row.scenes[2].items[0].id] },
      row => { row.scenes[0].items[1].piece.start++ },
      row => { row.scenes[0].items[0].piece.end++; row.scenes[0].items[1].piece.start++ },
    ]) {
      const { source_text, origin, identity_basis, ...draft } = structuredClone(saved)
      alter(draft)
      const reject = await page.request.patch(path, { data: {
        expected_basis_version: waiting.basis_version, structured_script: draft,
      } })
      assert.equal(reject.status(), 422, alter.toString())
      assert.deepEqual(await send(path), waiting)
    }
    const { checkPreparation } = await import('./script-handoff.mjs')
    await checkPreparation(page, send, path, [tail.text])
    await open()
    await button('核对接收人').click()
    await button('同步接收人与后场').click({ timeout: 2000 })
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 5000 })
    const current = (await send(path)).structured_script
    assert.equal(current.scenes[3].items[0].text, '江涛拿钥匙开门。')
    assert.deepEqual(current.recipient_edits[0].pending, [])
    console.log('拆分交接与后场核对', id, tail.id)
    return
  }
  await preview()
  await button('取消修改').click()
  assert.equal(await page.getByRole('textbox', { name: '动作', exact: true }).first().inputValue(), lines[0])
  assert.deepEqual(await send(path), before)
  const action = page.getByRole('textbox', { name: '动作', exact: true }).first()
  const person = page.getByRole('combobox', { name: /对应对象/ }).nth(2)
  const previous = await person.inputValue()
  const changed = lines[0].replaceAll('阿旧', '江涛')
  await action.fill(changed)
  await page.getByText('仅改正文，接收人引用仍需核对').waitFor({ timeout: 2000 })
  await action.fill(lines[0])
  await person.selectOption('person:' + replacement)
  await page.getByText('仅改引用，接收人正文仍需核对').waitFor({ timeout: 2000 })
  await action.fill(changed)
  await page.getByText('正文和引用已改，请核对持有变化及后场').waitFor({ timeout: 2000 })
  await button('保存').click()
  await page.getByText('请核对接收人、持有变化和后场，再保存剧本。').first().waitFor({ timeout: 3000 })
  assert.deepEqual(await send(path), before)
  await button('核实保存结果').click()
  await button('保存').waitFor()
  await person.selectOption(previous)
  await preview()
  await button('保留后场交接未决').click()
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 5000 })
  const waiting = await send(path)
  const pending = waiting.structured_script
  assert.equal(pending.scenes[0].items[0].text, changed)
  assert.deepEqual(pending.scenes.slice(1), original.scenes.slice(1))
  assert.deepEqual(pending.recipient_edits, [{ event_index: 0, started: replacement, pending: [original.scenes[2].items[0].id] }])
  assert.deepEqual(waiting.understanding, before.understanding)
  if (planPreview) {
    await page.goto(list)
    await button('原交接').click()
    await page.getByText('核对剧本差异', { exact: true }).click()
    const changes = await page.getByRole('region', { name: '剧本变化' }).innerText()
    assert.match(changes, /阿旧开始持有/)
    assert.match(changes, /江涛开始持有/)
    assert.match(changes, /第 3 场[\s\S]*交接未决/)
    assert.ok(!changes.includes(lines[1]))
    await button('返回画布列表').click()
    assert.deepEqual(await send(path), waiting)
    assert.equal(requests.length, 0)
    console.log('交接变化与未决位置', id)
    return
  }
  await open()
  await button('阅读剧本').click()
  await page.getByText(/人工调整.*钥匙.*江涛开始持有/).first().waitFor({ timeout: 3000 })
  await page.getByText(/第 3 场.*交接未决.*阿旧拿钥匙开门/).first().waitFor({ timeout: 3000 })
  await page.getByText(/原判仅作出处/).first().waitFor({ timeout: 3000 })
  await button('编辑剧本').click()
  if (process.argv.includes('--delivery')) {
    const { checkPreparation } = await import('./script-handoff.mjs')
    await checkPreparation(page, send, path, [lines[2]])
    await open()
  }
  await preview()
  await button('同步接收人与后场').click({ timeout: 2000 })
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 5000 })
  if (process.argv.includes('--delivery')) {
    const { checkPreparation } = await import('./script-handoff.mjs')
    await checkPreparation(page, send, path)
  }
  const synced = await send(path)
  const script = synced.structured_script
  assert.deepEqual(script.scenes[1], original.scenes[1])
  assert.deepEqual(script.conversion, original.conversion)
  assert.deepEqual(script.recipient_edits, [{ event_index: 0, started: replacement, pending: [] }])
  for (const i of [0, 2]) {
    const scene = script.scenes[i]
    const item = scene.items[0]
    assert.equal(item.text, lines[i].replaceAll('阿旧', '江涛'))
    const people = scene.participants.filter(p => item.participant_ids.includes(p.id))
    assert.ok(people.some(p => p.identity_id === replacement))
    assert.ok(!people.some(p => p.name === '阿旧'))
  }
  assert.deepEqual(synced.understanding, before.understanding)
  assert.deepEqual(synced.raw_text, before.raw_text)
  assert.equal(synced.summary, before.summary)
  const { source_text, origin: basis, identity_basis, ...draft } = script
  for (const edit of [[], [{ event_index: 0, started: replacement, pending: [original.scenes[1].items[0].id] }]]) {
    const reject = await page.request.patch(path, { data: {
      expected_basis_version: synced.basis_version, structured_script: { ...draft, recipient_edits: edit },
    } })
    assert.equal(reject.status(), 422)
  }
  assert.deepEqual((await send(path)).structured_script, script)
  // 接收人仍写原名，仅改接住者，不能靠残留的同名判断已同步。
  const partial = structuredClone(draft)
  partial.scenes[0].items[0].text = '林渡把钥匙交给阿旧，江涛接住了。'
  assert.equal((await page.request.patch(path, { data: {
    expected_basis_version: synced.basis_version, structured_script: partial,
  } })).status(), 422)
  assert.deepEqual(requests, [])
  // 经确认的持有承接必须共同采用，独立场维持原值。
  await open()
  await button('局部重做').click()
  await button('选择整章').click()
  await analyze('按现稿生成候选')
  await button('采用此项').first().click()
  assert.equal(await button('采用此项').nth(2).getAttribute('aria-pressed'), 'true')
  assert.equal(await button('采用此项').nth(1).getAttribute('aria-pressed'), 'false')
  await button('保留此项').nth(2).click()
  assert.ok(await button('预览所选修改').isDisabled())
  await button('采用此项').nth(2).click()
  await button('预览所选修改').click()
  await button('局部重做').click()
  assert.equal(await action.inputValue(), changed)
  await button('局部重做').click()
  assert.ok(await button('预览所选修改').isDisabled())
  await button('采用此项').first().click()
  await button('预览所选修改').click()
  await button('应用所选到本机稿').click()
  assert.deepEqual(await page.getByRole('textbox', { name: '动作', exact: true }).evaluateAll(rows => rows.map(el => el.value)),
    ['林渡递给江涛钥匙，江涛接住了。', lines[1], '江涛用钥匙开门。'])
  assert.deepEqual(await send(path), synced)
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 5000 })
  const revised = (await send(path)).structured_script
  assert.deepEqual(revised.recipient_edits, script.recipient_edits)
  assert.deepEqual(revised.conversion, script.conversion)
  assert.deepEqual(revised.scenes[1], original.scenes[1])
  assert.equal(requests.length, 1)
  console.log(id, revised.scenes[0].items[0].revision.task_id)
  if (process.env.CANVAS_BROWSER_DATABASE_URL) {
    const { verifyJointWrites } = await import('./chapterScriptWrites.mysql.mjs')
    await verifyJointWrites({ device, api, studio, url, id, raw })
  }
}

try {
  await verifyRecipient()
} finally {
  await cleanup()
}
