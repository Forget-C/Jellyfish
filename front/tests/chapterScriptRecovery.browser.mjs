import { writeFile, unlink } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, createChapter, analyzeChapter } from './chapter-entry.mjs'

const raw = '林渡追出办公室，穿过走廊。林渡愤怒。林渡停下。'
const identities = [{ name: '林渡', unit: 1, excerpt: '林渡追出办公室', attributes: { kind: 'person' }, reason: '追逐者' }]
const references = [1, 2, 3].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡追出办公室'],
}))
const { api, studio, output, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-46-', port: 16746, apiPort: 17746,
  env: { CANVAS_BROWSER_ANALYSIS_GATE: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: { parts: [
      { excerpt: '林渡追出办公室，穿过走廊。', kind: 'action' },
      { excerpt: '林渡愤怒。', kind: 'note' },
      { excerpt: '林渡停下。', kind: 'action' },
    ] } }),
    CANVAS_BROWSER_REWRITE: JSON.stringify({
      '': { changes: [{ index: 0, text: '林渡转过身。' }] },
    }) },
})
console.log(output)
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '转身', raw: '人物设定：林渡，车站值班员。' })
  const read = () => send(studio + '/chapters/' + id)
  await button('剧本').click()
  await button('手动编写').click()
  await button('继续手写').click()
  await button('插入空场').click()
  await field('场头').fill('车站 · 夜')
  await button('添加动作').click()
  await field('动作').fill('林渡回头。')
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const saved = await read()
  await field('动作').fill('林渡转身。')
  await button('局部重做').click({ timeout: 3000 })
  const pane = page.getByRole('region', { name: '按现稿调整' })
  await pane.getByLabel('林渡转身。', { exact: false }).check()
  const gate = output + '/browser.ready'
  async function start(name, count) {
    const accepted = page.waitForResponse(r => r.url().endsWith('/analysis/tasks') && r.request().method() === 'POST')
    await button(name).click()
    const response = await accepted
    assert.ok(response.ok(), await response.text())
    const deadline = Date.now() + 10000
    while ((await send(controls)).analysis_calls?.length !== count) {
      assert.ok(Date.now() < deadline, '受控提供方未收到任务')
      await page.waitForTimeout(100)
    }
    return (await response.json()).data.task_id
  }
  const task = await start('按现稿生成候选', 1)
  await button('编辑原文').click()
  await open()
  await button('剧本').click()
  await button('取消分析').waitFor()
  assert.ok(await button('保存').isDisabled())
  await page.getByText(/分析中.*%/).waitFor({ timeout: 2500 })
  await field('动作').fill('林渡停步。')
  await writeFile(gate, '')
  await button('取消分析').waitFor({ state: 'hidden' })
  await pane.getByText(/林渡转过身。/).waitFor({ timeout: 3500 })
  await page.getByText(/已用请求.*1/).waitFor()
  await page.goto(url + '&edit=' + id + '&sourceTask=' + task)
  await pane.getByText(/林渡转过身。/).waitFor({ timeout: 3500 })
  assert.equal(await field('动作').inputValue(), '林渡停步。')
  assert.ok(await button('采用此项').isDisabled())
  await page.waitForFunction(() => document.activeElement.id.startsWith('script-'), null, { timeout: 3000 })
  await pane.getByText(/发起时的剧本.*林渡转身。/).waitFor({ timeout: 2500 })
  const other = await device()
  await other.goto(url + '&edit=' + id + '&sourceTask=' + task)
  await other.getByText(/林渡转过身。/).first().waitFor()
  assert.equal(await other.getByRole('textbox', { name: '动作', exact: true }).inputValue(), '林渡回头。')
  assert.ok(await other.getByRole('button', { name: '采用此项', exact: true }).isDisabled())
  await other.close()
  assert.deepEqual(await read(), saved)
  assert.equal((await send(controls)).analysis_calls.length, 1)
  const result = key => send(api + '/api/v1/film/tasks/' + key + '/result')
  const waitStopped = async key => {
    const deadline = Date.now() + 12000
    while ((await result(key)).status !== 'cancelled') {
      assert.ok(Date.now() < deadline)
      await page.waitForTimeout(100)
    }
  }
  const beginConversion = async title => {
    await enterUnderstanding({ page, url, index: 1, title, raw })
    await button('剧本').click()
    await button('生成剧本').click()
    for (const label of ['授权补查全文身份', '授权补查指代']) {
      await analyzeChapter(page, { id: 'drafts', api, send }, label)
    }
    await unlink(gate)
    const count = (await send(controls)).analysis_calls.length
    const key = await start('按原稿生成候选', count + 1)
    const draft = (await result(key)).metadata.draft_id
    console.log(title, draft, key)
    return { key, draft }
  }
  const old = await beginConversion('改稿')
  await field('章节原文').fill(raw + '修改后。')
  await writeFile(gate, '')
  await button('取消分析').waitFor({ state: 'hidden' })
  await page.goto(url + '&newDraft=' + old.draft + '&sourceTask=' + old.key)
  await page.getByText('输入已变化，旧候选仅供对照。').waitFor({ timeout: 4000 })
  assert.equal(await field('章节原文').inputValue(), raw + '修改后。')
  assert.ok(await button('应用到本机稿').isDisabled())
  const stopping = await beginConversion('建章停止')
  await button('返回').click()
  await page.goto(url + '&newDraft=' + stopping.draft + '&sourceTask=' + stopping.key)
  await button('取消分析').waitFor()
  assert.ok(await button('创建并继续').isDisabled())
  await button('取消分析').click()
  await page.getByText(/正在核实分析停止状态/).first().waitFor()
  assert.equal((await result(stopping.key)).status, 'running')
  assert.ok(await button('创建并继续').isDisabled())
  await writeFile(gate, '')
  await waitStopped(stopping.key)
  await button('取消分析').waitFor({ state: 'hidden' })
  const early = await createChapter(page, false)
  const created = await send(studio + '/chapters/' + early)
  assert.equal(created.structured_script, null)
  assert.equal(created.understanding.identity_reading.identities[0].name, '林渡')
  const abandoned = await beginConversion('同名章')
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await field('章节原文').waitFor({ state: 'hidden' })
  await enterUnderstanding({ page, url, index: 1, title: '同名章', raw: '新稿' })
  const fresh = await createChapter(page, false)
  assert.notEqual(fresh, abandoned.draft)
  const replacement = studio + '/chapters/' + fresh
  const before = await send(replacement)
  await writeFile(gate, '')
  await waitStopped(abandoned.key)
  assert.deepEqual(await send(replacement), before)
  await page.goto(url + '&newDraft=' + abandoned.draft + '&sourceTask=' + abandoned.key)
  await page.getByText('本机已放弃这份新建稿').waitFor()
  assert.equal(await field('章节原文').count(), 0)
} finally {
  await cleanup()
}
