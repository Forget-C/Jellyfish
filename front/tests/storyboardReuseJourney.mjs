import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

export async function reuseJourney({ division, page, button, send, controls, chapters, query, dashboard, raw, mentions,
  references, studio, document, output, runUrl, adaptation }) {
  const chapter = chapters + '/planning'
  const originalUrl = page.url()
  const baseline = await send(controls)
  const started = Date.now()
  const stages = []
  const mark = async stage => {
    const receipt = await send(controls)
    assert.equal(receipt.media_calls.length, 0, stage)
    stages.push({ stage, elapsedMs: Date.now() - started, requests: receipt.model_invocations - baseline.model_invocations })
    return receipt
  }
  // 为同一章补一条尚待裁决的人工指代。A 已确定的指代应继续沿用。
  const start = raw.indexOf('他走')
  const people = ['工程师', '林渡'].map(name => {
    const { identity_id: id, start, end, excerpt } = mentions.find(m => m.name === name)
    return { id, name, start, end, excerpt, source: 'manual', mentioned_only: false }
  })
  const targets = people.map(p => p.id)
  people[0].references = [{ start, end: start + 1, excerpt: '他', targets, certainty: '多候选',
    evidence: [{ start, end: start + 3, excerpt: '他走来' }] }]
  await send(chapter, { source_identities: people }, 'PATCH')
  const create = async () => {
    await page.goto(dashboard + '&canvases=planning')
    await restoreDivision(page, studio, 'planning', division)
    await button('确认划分').click()
    await button('批量提取对象').waitFor()
    return chapter + '/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  }
  const path = await create()
  const read = () => send(path + query)
  const plan = await read()
  const key = start + '-' + (start + 1)
  assert.deepEqual(Object.keys(plan.adopted_understanding.questions), [key])
  await mark('复用章节并确认结构')
  assert.deepEqual(plan.adopted_understanding.mentions, mentions)
  assert.ok(!JSON.stringify(plan).includes(adaptation))
  const scene = plan.scenes[0]
  const b = await send(path + query, { revision: plan.revision, stage: 'configure',
    source_version: plan.source_version, source_notes: plan.source_notes,
    scenes: plan.scenes.map((row, i) => ({ ...row, selected: i === 0, shooting_strategy: 'original' })) }, 'PUT')
  const note = '本方案只拍首场，使用冷色光。'
  await send(path + '/context' + query, { revision: b.revision, scene_id: scene.id, model_id: null, note }, 'PUT')
  await page.reload()
  await button('查看场次 · ' + scene.title).click()
  assert.deepEqual(plan.adopted_understanding.references, references)
  await button('仅本方案选用工程师').click({ timeout: 4000 })
  const prior = await send(chapter)
  assert.deepEqual(prior.source_identities[0].references[0].targets, targets)
  await button('反馈到章节').click()
  await page.getByLabel('确认替换这条人工决定').check()
  await button('确认为故事设定并反馈').click()
  await page.getByText('已反馈到章节', { exact: true }).waitFor()
  const corrected = await send(chapter)
  assert.deepEqual(corrected.source_identities[0].references[0].targets, [targets[0]])
  assert.deepEqual(corrected.source_explanations, prior.source_explanations)
  assert.ok(!JSON.stringify(corrected).includes(note))
  await mark('一次反馈')
  await page.reload()
  await button('预览同步影响').click()
  const preview = await send(path + '/sync-preview' + query)
  assert.deepEqual(preview.dependent, [])
  assert.deepEqual(preview.direct, [scene.id])
  const before = await read()
  await button('暂缓同步').click()
  assert.deepEqual(await read(), before)
  await button('预览同步影响').click()
  await button('遵循原意').click()
  await button('同步理解').click()
  await button('预览同步影响').waitFor({ state: 'hidden' })
  const synced = await read()
  assert.equal(synced.understanding_updated, false)
  assert.equal(synced.adopted_understanding.questions?.[key], undefined)
  const syncedUrl = page.url()
  const fresh = await send(await create() + query)
  assert.equal(fresh.adopted_understanding.questions?.[key], undefined)
  assert.deepEqual(fresh.adopted_understanding, synced.adopted_understanding)
  assert.equal((await mark('暂缓、局部同步与新建核对')).model_invocations, baseline.model_invocations)
  await page.goto(syncedUrl)
  await button('查看场次 · ' + scene.title).click()
  await button('跳过对象参考').click({ timeout: 4000 })
  await button('生成本场分镜').click()
  await button('创建画布').click({ timeout: 9000 })
  await page.waitForURL('**/canvases/*')
  await page.reload()
  await button('对象参考').waitFor()
  const canvas = studio + '/generation-canvases/' + page.url().split('/').pop() + query
  const result = (await send(canvas)).document
  assert.equal(result.storyboard.shots.length, 4)
  assert.equal(result.fixed_source.delivery.scenes[0].shooting_notes[0].text, note)
  assert.equal(result.storyboard.objects.length, 0)
  assert.ok(!JSON.stringify(result).includes(adaptation))
  const fixed = result.fixed_source
  assert.deepEqual(fixed.delivery.understanding.mentions, mentions)
  assert.deepEqual(fixed.delivery.understanding.references, references)
  assert.deepEqual(fixed.source_classifications, synced.adopted_understanding.classifications)
  assert.deepEqual(fixed.source_identities[0].references[0].targets, [targets[0]])
  const delivered = await mark('首场纯文字设计、交付重开')
  assert.equal(delivered.group_designs.length, baseline.group_designs.length + 1)
  const design = delivered.group_designs.at(-1)
  assert.deepEqual(design.objects, [])
  assert.ok(design.shooting_notes.some(row => row.text === note))
  assert.ok(!JSON.stringify(design).includes(adaptation))
  await page.goto(originalUrl)
  await page.locator('[data-card-id="' + document.fixed_source.card_id + '"]').press('Enter')
  await page.getByText('固定原文依据', { exact: true }).click()
  await button('比较最新依据').click()
  await page.getByText('故事身份已变化', { exact: true }).waitFor()
  assert.equal(await button('同步理解').count(), 0)
  assert.deepEqual((await send(runUrl(''))).document, document)
  assert.deepEqual((await send(canvas)).document, result)
  const final = await mark('已交付画布只读比较')
  assert.equal(final.model_invocations, delivered.model_invocations)
  const sizes = final.text_sizes.slice(baseline.text_sizes.length)
  assert.equal(sizes.length, stages.at(-1).requests)
  assert.ok(sizes.every(size => size.full_text === 0))
  const metrics = { stages, independentAnalysis: false, manualCorrections: 1, directScenes: preview.direct.length,
    choices: { adoptStructure: 2, selectScene: 1, adaptation: 1, skipReferences: 1, deliver: 1 },
    designs: 1, shots: result.storyboard.shots.length, requests: sizes.length, sizes }
  writeFileSync(output + '/reuse-usage.json', JSON.stringify(metrics, null, 2))
  return metrics.requests
}
