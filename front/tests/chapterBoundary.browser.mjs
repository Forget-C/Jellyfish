import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const first = '风从内室卷到院外。'
const gap = '灯下又下起雪。'
const restricted = process.argv.includes('--restricted')
const extra = restricted ? ['场3 那人的梦', '动作：门又开了。', '场4 梦境延续', '动作：又一场雪。', '场5 回到现实', '动作：门仍关着。'] : []
const raw = ['场1 黑场。', '镜 01，近景', '  动作：林渡打开门', first, gap, '动作：钟停了', restricted ? '场2 阿旧所在庭院' : '场2 庭院', '动作：铁门合上', ...extra].join('\n')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-boundary-', port: 16721, apiPort: 17721,
  env: { JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [{ name: '林渡', unit: 3, excerpt: '林渡打开门', attributes: { kind: 'person' }, reason: '开门的人' },
      ...(restricted ? [{ name: '阿旧', unit: 7, excerpt: '阿旧', attributes: { kind: 'person' }, reason: '庭院中' }] : [])] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify([{ occurrence: 1, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '开门者', evidence: ['林渡打开门'] },
      ...(restricted ? [{ occurrence: 1, excerpt: '那人', targets: [0, 1], certainty: '多候选', role: '主体', reason: '梦境归属未明', evidence: ['林渡打开门', '阿旧所在庭院'] }] : [])]),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: { parts: [
      { excerpt: first, kind: 'action', location: '院外', location_start: raw.indexOf('内室') },
      { excerpt: gap, kind: 'description', boundary_question: '下雪是否另起一场？' },
    ] } }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const title = '灯下'
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw })
  const read = () => send(studio + '/chapters/' + id)
  await button('剧本').click()
  await button('生成剧本').click()
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  await analyzeChapter(page, { id, api, send }, '授权补查指代')
  const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saving).ok())
  await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
  const before = await read()
  await open()
  if (await button('生成剧本').count() === 0) await button('剧本').click()
  await button('生成剧本').click()
  await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
  const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  const candidate = result.script_candidate
  assert.deepEqual(candidate.scenes.map(scene => scene.items.map(i => i.text)), [['镜 01，近景', '林渡打开门', first], ['铁门合上'], ...(restricted ? [['门仍关着。']] : [])])
  assert.equal(result.script_waits.find(w => w.boundary_question).excerpt, gap + '\n动作：钟停了')
  assert.deepEqual(result.script_repairs, [{ field: 'location', original: raw.indexOf('内室'), corrected: raw.indexOf('院外'), excerpt: '院外' }])
  assert.deepEqual(await read(), before)
  await page.getByText('下雪是否另起一场？', { exact: true }).waitFor({ timeout: 4000 })
  const pending = await page.request.patch(studio + '/chapters/' + id, { data: {
    expected_basis_version: before.basis_version, structured_script: candidate,
  } })
  assert.equal(pending.status(), 409)
  assert.match(await pending.text(), /场界/)
  await button('核对场界原文').click()
  const input = page.getByRole('textbox', { name: '章节原文', exact: true })
  await page.waitForFunction(el => el.selectionEnd > el.selectionStart, await input.elementHandle())
  assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), gap + '\n动作：钟停了')
  const invalid = await page.request.post(studio + '/chapters/' + id + '/analysis/tasks', { data: {
    scope: 'script', spans: [{ start: 0, end: raw.length }], basis_version: before.basis_version, request_id: crypto.randomUUID(),
    boundary: { task_id: candidate.conversion.task_id, start: raw.indexOf(gap) + 1, placement: 'continue' },
  } })
  assert.equal(invalid.status(), 409)
  const resumed = await analyzeChapter(page, { id, api, send }, restricted ? '另起一场并续做' : '留在本场并续做')
  assert.equal(resumed.budget.task.used.requests, 0)
  const completed = resumed.script_candidate
  if (restricted) {
    assert.deepEqual(resumed.script_waits.map(w => w.excerpt), [extra.slice(0, 4).join('\n')])
    assert.deepEqual(completed.scenes[1].items.map(i => i.text), [gap, '钟停了'])
    assert.deepEqual(completed.scenes.slice(2), candidate.scenes.slice(1))
    const denied = await page.request.patch(studio + '/chapters/' + id, { data: {
      expected_basis_version: before.basis_version, structured_script: completed,
    } })
    assert.equal(denied.status(), 409)
    assert.deepEqual(await read(), before)
  } else {
    assert.equal(resumed.script_waits, undefined)
    assert.deepEqual(completed.scenes[1], candidate.scenes[1])
    assert.deepEqual(completed.scenes[0].items.slice(0, 3), candidate.scenes[0].items)
    assert.deepEqual(completed.scenes[0].items.slice(3).map(item => item.text), [gap, '钟停了'])
    for (const link of completed.conversion.links) assert.equal(raw.slice(link.start, link.end), link.excerpt)
    assert.deepEqual(await read(), before)
    await button('应用到本机稿').click()
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    assert.deepEqual((await read()).structured_script.scenes, completed.scenes)
  }
  console.log(id, candidate.conversion.task_id, completed.conversion.task_id)
} finally {
  await cleanup()
}
