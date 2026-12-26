import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-performance-', port: 16834, apiPort: 17834,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '厂房', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const script = {
    objects: [{ id: 'lin', name: '林渡', origin: 'manual' }, { id: 'caller', name: '来电者', origin: 'manual' }],
    scenes: [{
      id: 'office', location: '办公室',
      participants: [{ id: 'listener', name: '林渡', object_id: 'lin' }, { id: 'voice', name: '来电者', object_id: 'caller' }],
      items: [
        { id: 'mistake', kind: 'action', text: '林渡想确认钥匙下落，误认来电者是弟弟。', participant_ids: ['listener'],
          attributes: { knowledge: '只有观众听清旁白揭示的冒名者身份' } },
        { id: 'lie', kind: 'dialogue', text: '我没拿钥匙。', attributes: { delivery: '电话', performance: '撒谎' },
          participant_ids: ['voice', 'listener'], participation: {
            voice: { modes: ['voice'], roles: ['speaker'] }, listener: { modes: ['present'], roles: ['listener'] },
          } },
      ],
    }, { id: 'later', participants: [{ id: 'other', name: '林渡', object_id: 'lin' }],
      items: [{ id: 'truth', kind: 'action', text: '次日林渡发现真相。', participant_ids: ['other'] }] }],
  }
  const chapter = await send(path, { structured_script: script }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await page.getByLabel('表演要求', { exact: true }).fill('反应克制')
  await page.getByLabel('摄影要求', { exact: true }).fill('冷色逆光')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('让观众先知道真相')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const before = await send(detail)
  const chosen = {}
  for (const participant of ['listener', 'voice']) {
    await click('编辑人物表演')
    await page.getByLabel('表演参与者').selectOption(participant)
    const task = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click('授权生成人物表演')
    const receipt = await task
    assert.ok(receipt.ok(), await receipt.text())
    const taskId = (await receipt.json()).data.task_id
    await page.getByText('表演候选待核对', { exact: true }).waitFor({ timeout: 12000 })
    const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
    console.log(id, plan.id, taskId, result.usage.plan)
    const calls = (await send(controls)).direction_calls
    assert.match(calls.at(-2)[0], /听见、理解与相信/)
    const scope = JSON.parse(calls.at(-1).at(-1))
    assert.equal(scope.target, participant)
    assert.equal(scope.requirements.performance_requirements, '反应克制')
    assert.equal(scope.statement, '让观众先知道真相')
    assert.deepEqual(scope.scenes.map(s => s.id), ['office'])
    assert.match(scope.scenes[0].items[0].attributes.knowledge, /只有观众/)
    assert.equal(scope.scenes[0].items[1].text, '我没拿钥匙。')
    assert.deepEqual(scope.scenes[0].items[1].participants[0].modes, ['voice'])
    assert.doesNotMatch(JSON.stringify(calls), /次日林渡|冷色逆光|黑场。/)
    const text = await page.getByLabel('本场表演决定').inputValue()
    assert.match(text, participant === 'listener' ? /误认.*目光.*手抖/ : /掩饰.*呼吸.*沉默.*再答/)
    assert.doesNotMatch(text, /保护同伙/)
    if (participant === 'voice') await page.getByText(/可选演绎.*保护同伙/).waitFor()
    assert.deepEqual((await send(detail)).direction.performance ?? {}, chosen)
    const save = page.waitForResponse(r => r.url() === detail.replace(api, origin) && r.request().method() === 'PUT')
    await click('采用表演决定')
    const response = await save
    assert.equal(response.request().postDataJSON().direction_task_id, taskId)
    assert.ok(response.ok(), await response.text())
    chosen[participant] = text
    await page.locator('p').filter({ hasText: text }).waitFor()
  }
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  for (const text of Object.values(chosen)) await page.locator('p').filter({ hasText: text }).waitFor()
  const reopened = await send(detail)
  assert.deepEqual(reopened.direction, { ...before.direction, performance: chosen })
  assert.deepEqual(reopened.production_objects, before.production_objects)
  assert.deepEqual(reopened.structured_script, before.structured_script)
  assert.deepEqual((await send(path)).understanding, chapter.understanding)
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.equal((await send(controls)).direction_calls.length, 4)
  console.log('reopened', reopened.revision)
} finally { await cleanup() }
