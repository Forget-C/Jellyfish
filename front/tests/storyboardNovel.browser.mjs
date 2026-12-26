import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-novel-', port: 4843, apiPort: 8843, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  page.setDefaultNavigationTimeout(60000)
  const button = name => page.getByRole('button', { name, exact: true })
  const parts = ['夜幕降临，领奖人手持金色奖杯，走出场馆。', '次日清晨，领奖人依然手持金色奖杯，推开家门。']
  const raw = parts.join('')
  const chapter = await page.request.post(studio + '/chapters', { data: {
    id: 'novel', project_id: 'canvas-project', title: '归家', index: 0, raw_text: raw,
  } })
  assert.ok(chapter.ok())
  const setup = await page.request.post(api + '/test/runtime-controls', { data: { report_mode: 'pairs',
    organization_sources: Object.fromEntries(parts.map(text => [text, [
      { name: '金色奖杯', kind: 'prop', excerpt: '手持金色奖杯', description: '同一座奖杯' },
    ]])) } })
  assert.ok(setup.ok())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await restoreDivision(page, studio, 'novel')
  await page.getByText('智能划分将先补分析全文，共用本次操作额度。').waitFor({ timeout: 5000 })
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).model_invocations ?? 0, 0)
  await button('智能划分').click()
  await button('放弃候选').waitFor()
  await button('确认划分').click()
  await button('批量提取对象').click()
  await button('提取所选（2 场）').click()
  await page.getByRole('article', { name: '金色奖杯 · 待确认' }).waitFor()
  await button('全场对象管理').click()
  await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: /^金色奖杯 道具 · 2 场/ }).waitFor()
  const path = studio + '/chapters/novel/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  const read = async suffix => (await (await page.request.get(path + suffix + '?project_id=canvas-project')).json()).data
  const draft = await read('')
  assert.deepEqual(draft.scenes.map(item => raw.slice(item.span.start, item.span.end)), parts)
  const { items } = await read('/cross-scene-objects')
  assert.equal(items.length, 2)
  assert.ok(items[0].story_id && items[0].story_id === items[1].story_id)
  for (const { candidate, scene_id } of items) {
    const offset = draft.scenes.find(scene => scene.id === scene_id).span.start
    assert.equal(raw.slice(offset + candidate.span.start, offset + candidate.span.end), '手持金色奖杯')
  }
  const calls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.deepEqual(calls.division_readings, [raw])
  assert.equal(calls.note_objects.length, 2)
  assert.equal(calls.organization_calls.length, 1)
  assert.equal(calls.clue_calls?.length ?? 0, 0)
} finally {
  await cleanup()
}
