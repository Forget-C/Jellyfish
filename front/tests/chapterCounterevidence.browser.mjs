import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡进门。阿青喊林先生。另一位林先生扶住他。林渡本人签字。远处林姓男子招手。'
const identities = [{ unit: 1, name: '林渡', excerpt: '林渡进门', attributes: { kind: 'person' }, reason: '进门者',
  aliases: [{ unit: 1, excerpt: '林先生', occurrence: 1, conditions: { speaker: '阿青' } }] }]
const mentions = [{
  unit: 1, excerpt: '另一位林先生', kind: '称谓',
  candidates: [{ target: 0, evidence: { unit: 1, excerpt: '林渡进门' }, reason: '同姓', uncertainty: '两人同场' }],
  question: { kind: '新反证', counterevidence: [{ unit: 1, excerpt: '另一位林先生扶住他' }],
    impact: '被扶者未定', suggestion: '核对称谓适用范围' },
}]
mentions.push({ ...mentions[0], excerpt: '林姓男子', question: { ...mentions[0].question,
  counterevidence: [{ unit: 1, excerpt: '远处林姓男子招手' }], impact: '招手者未定' } })
const references = [{ excerpt: '林渡本人', role: '主体', reason: '署名', targets: [0],
  evidence: ['林渡进门'], certainty: '已确定', origin: '原文明示' }]
references.push({ ...references[0], excerpt: '他', reason: '依赖有反证的称谓', evidence: ['另一位林先生'] })
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-counter-', port: 15142, apiPort: 18142,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const chapter = studio + '/chapters/counter'
  const read = async () => (await send(chapter)).understanding
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'counter', index: 98, project_id: 'canvas-project', title: '反证核对', raw_text: raw,
  } })
  assert.ok(created.ok(), await created.text())
  async function open() {
    await page.goto(url)
    await button(/反证核对 · 编辑章节/).click()
    await button('故事理解').click()
    await button('故事身份').click()
  }
  const dialog = page.getByRole('dialog', { name: '确认本章' })
  const save = async () => {
    await button('确认所选到草稿').click()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
  }
  await open()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 1').waitFor()
  await button('确认本章').click()
  await dialog.getByRole('checkbox', { name: /身份.*林渡/ }).check()
  await dialog.getByText('分别确认', { exact: true }).click({ timeout: 3000 })
  for (const name of [/姓名/, /类型/, /称谓条件.*阿青/, /依据.*进门者/]) {
    await dialog.getByRole('checkbox', { name }).check()
  }
  await save()
  const initial = await read()
  assert.equal(initial.confirmations.length, 5)
  await open()
  await button('分析设置').click()
  await button('逐处指代').click()
  await button('原文提及 2').waitFor()
  const updated = await read()
  assert.deepEqual(updated.confirmations, initial.confirmations)
  assert.deepEqual(updated.identity_reading, initial.identity_reading)
  assert.equal(updated.references.length, 1)
  assert.equal(updated.references[0].excerpt, '林渡本人')
  assert.deepEqual(updated.references[0].targets, [initial.identity_reading.identities[0].id])
  assert.equal(updated.references[0].origin, '原文明示')
  await button('确认本章').click()
  const first = dialog.getByRole('article').filter({ hasText: '被扶者未定' })
  const second = dialog.getByRole('article').filter({ hasText: '招手者未定' })
  const expand = async () => {
    await first.getByText('查看明细').click()
    await second.getByText('查看明细').click()
  }
  await expand()
  await dialog.getByText(/另一位林先生扶住他/).waitFor()
  await dialog.getByText(/被扶者未定/).waitFor()
  await first.getByRole('radio', { name: '保留原值' }).click()
  await save()
  assert.equal((await read()).source_mentions[0].review.paused, true)
  await open()
  await button('确认本章').click()
  await expand()
  await first.getByText('补充解释').click()
  await first.getByPlaceholder('说明判断依据').fill('另一位与进门者同姓，两人同时在场')
  await second.getByText('补充解释').click()
  await second.getByPlaceholder('说明判断依据').fill('另有路人')
  assert.equal(await first.getByPlaceholder('说明判断依据').inputValue(), '另一位与进门者同姓，两人同时在场')
  await page.route('**/identity-preview', route => route.abort(), { times: 1 })
  await button('确认所选到草稿').click()
  await dialog.getByRole('alert').waitFor()
  const retry = dialog.getByRole('button', { name: '确认所选到草稿', exact: true })
  assert.equal(await retry.getAttribute('aria-busy'), 'false')
  assert.ok(await retry.isEnabled())
  assert.equal(await first.getByPlaceholder('说明判断依据').inputValue(), '另一位与进门者同姓，两人同时在场')
  assert.equal(await second.getByPlaceholder('说明判断依据').inputValue(), '另有路人')
  const resubmitted = page.waitForResponse(r => r.url().endsWith('/identity-preview') && r.request().method() === 'POST')
  await save()
  assert.equal((await resubmitted).status(), 200)
  const resolved = await read()
  assert.equal(resolved.source_mentions[0].review.explanation, '另一位与进门者同姓，两人同时在场')
  assert.equal(resolved.source_mentions[1].review.explanation, '另有路人')
  assert.equal(resolved.source_mentions[0].review.paused, false)
  assert.deepEqual(resolved.references, updated.references)
  assert.deepEqual(resolved.confirmations, initial.confirmations)
  const changes = { edits: {}, selections: [] }
  const preview = async review => page.request.post(chapter + '/identity-preview', {
    data: { role_changes: { ...changes, review } },
  })
  const [conflict] = (await (await preview()).json()).data.conflicts
  assert.equal((await preview({ key: conflict.key, action: '纠正', explanation: '  ' })).status(), 422)
  assert.equal((await preview({ key: '过期', action: '重新开放' })).status(), 422)
  const valid = { key: conflict.key, action: '暂缓' }
  for (const batch of [{ reviews: [valid, valid] }, { review: valid, reviews: [valid] }, { reviews: [] }]) {
    const rejected = await page.request.post(chapter + '/identity-preview', {
      data: { role_changes: { ...changes, ...batch } },
    })
    assert.equal(rejected.status(), 422)
  }
  assert.deepEqual(await read(), resolved)
  for (const action of ['重新开放', '暂缓', '纠正']) {
    await open()
    await button('确认本章').click()
    await expand()
    await first.getByRole('radio', { name: action }).check()
    if (action === '纠正') await first.getByPlaceholder('说明判断依据').fill('明确排除此处林渡，另一位另待查')
    await save()
    const saved = await read()
    assert.equal(saved.source_mentions[0].review.action, action)
    assert.equal(saved.source_mentions[0].review.paused, action !== '纠正')
    assert.deepEqual(saved.confirmations, initial.confirmations)
    assert.deepEqual(saved.references, updated.references)
  }
  const calls = (await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls
  assert.equal(calls.length, 2)
  assert.equal(JSON.parse(calls[1]).identities[0].name, '林渡')
} finally {
  await cleanup()
}
