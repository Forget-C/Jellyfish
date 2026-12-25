import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '第12A场 车间 夜\n动作：林渡转身。\n林渡（低声）：还要 3.5 元。'
const identities = [{ name: '林渡', unit: 2, excerpt: '林渡转身', attributes: { kind: 'person' }, reason: '动作主体' }]
const references = [1, 2].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡转身'],
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-conversion-', port: 16714, apiPort: 17714,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '车间', raw })
  const read = () => send(studio + '/chapters/' + id)
  await button('编辑原文').click()
  const field = name => page.getByRole('textbox', { name, exact: true })
  const source = field('章节原文')
  await source.focus()
  await source.evaluate(el => el.setSelectionRange(14, 19))
  await button('选段添加解释').click()
  await field('解释1内容').fill('转身时仍在车间')
  await button('确认此解释').click()
  await button(/已确认.*转身时仍在车间/).waitFor()
  const explained = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await explained).ok())
  await open()
  await button('剧本').click()
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) {
    await analyzeChapter(page, { id, api, send }, label)
  }
  const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saving).ok())
  await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'), null, { timeout: 6000 })
  const before = await read()
  assert.equal(before.understanding_unsaved, false)
  await open()
  if (await button('生成剧本').count() === 0) await button('剧本').click()
  await button('生成剧本').click()
  await button('按原稿生成候选').waitFor({ timeout: 3000 })
  const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  assert.equal(result.script_candidate.scenes[0].heading, '车间 夜')
  const candidate = result.script_candidate
  assert.deepEqual(candidate.conversion.explanations, before.source_explanations)
  assert.equal(candidate.conversion.explanations[0].text, '转身时仍在车间')
  assert.equal(candidate.conversion.references.length, 2)
  assert.equal(candidate.scenes.length, 1)
  const [scene] = candidate.scenes
  const [actor] = scene.participants
  assert.equal(actor.identity_id, before.understanding.identity_reading.identities[0].id)
  assert.deepEqual(scene.items.map(i => i.participant_ids), [[actor.id], [actor.id]])
  assert.equal(scene.items[1].attributes.performance, '（低声）')
  assert.equal(scene.items[1].participation[actor.id].roles[0], 'speaker')
  assert.equal(result.applied, false)
  assert.equal(result.budget.task.used.requests, 0)
  console.log(id, candidate.conversion.task_id, candidate.conversion.links.length)
  const preview = page.getByRole('region', { name: '剧本候选' })
  await preview.getByText('还要 3.5 元。', { exact: true }).first().waitFor({ timeout: 3000 })
  await button('查看动作出处').click()
  await preview.getByText('原文 [14,19) · 林渡转身。', { exact: true }).waitFor()
  await button('从原处查看剧本').click()
  await preview.getByText('第 1 场 · 动作 · 林渡转身。', { exact: true }).waitFor()
  await button('暂不应用').click()
  assert.deepEqual(await read(), before)
  await button('查看剧本候选').click()
  await button('应用到本机稿').click()
  await page.getByText('仅本机草稿', { exact: true }).waitFor()
  assert.deepEqual(await read(), before)
  await page.reload()
  const dialogue = target => target.getByRole('textbox', { name: '对白', exact: true })
  assert.equal(await dialogue(page).inputValue(), '还要 3.5 元。')
  const forged = structuredClone(candidate)
  forged.conversion.links[0].start++
  const rejected = await page.request.patch(studio + '/chapters/' + id, { data: {
    expected_basis_version: before.basis_version, structured_script: forged,
  } })
  assert.equal(rejected.status(), 409)
  assert.deepEqual(await read(), before)
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const saved = await read()
  assert.equal(saved.structured_script.origin, 'converted')
  assert.deepEqual(saved.structured_script.conversion, candidate.conversion)
  assert.deepEqual(saved.structured_script.scenes, candidate.scenes)
  assert.deepEqual(saved.understanding, before.understanding)
  const reader = await device()
  await reader.goto(url)
  await reader.getByRole('button', { name: /车间 · 编辑章节/ }).click()
  await reader.getByRole('button', { name: '剧本', exact: true }).click()
  assert.equal(await dialogue(reader).inputValue(), '还要 3.5 元。')
  await reader.getByRole('button', { name: '查看对白出处' }).click()
  await reader.getByText(/原文 .* · 还要 3.5 元。/).waitFor()
  await reader.getByText('原稿范围 [0,' + raw.length + ')', { exact: true }).waitFor()
  console.log('跨设备重读通过', saved.structured_script.origin)
} finally {
  await cleanup()
}
