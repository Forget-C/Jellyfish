import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-division-preview-', port: 4892, apiPort: 8892,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultNavigationTimeout(60000)
  const scenes = Array.from({ length: 5 }, (_, i) =>
    `第${i + 1}场｜雨夜。镜${3*i+1} 雨落。镜${3*i+2} 旁白中浮现童年回忆。镜${3*i+3} 镜头推向窗外。${'屋外雨声渐弱。'.repeat(35)}`)
  const note = '场记衔接说明：雨伞始终留在门口。'
  const noteStart = scenes.join('\n').length + 1
  const source_classifications = [{ id: 'note', start: noteStart, end: noteStart + note.length,
    excerpt: note, category: '连续性说明' }]
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'preview', project_id: 'canvas-project', title: '雨夜', index: 1, source_classifications, raw_text: [...scenes, note].join('\n') },
  })
  assert.ok(response.ok(), await response.text())
  const llm = api + '/api/v1/llm'
  const settings = (await (await page.request.get(llm + '/model-settings')).json()).data
  const setTools = async tool_results => {
    const result = await page.request.patch(llm + '/models/' + settings.default_text_model_id, {
      data: { capability_profile: { tool_calling: true, tool_results, parallel_tool_calls: false,
        streaming_tool_arguments: false, json_schema: false } },
    })
    assert.ok(result.ok(), await result.text())
  }
  await setTools(false)
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode([...scenes, note].join('\n')))).toString('hex')
  const submitDivision = () => page.request.post(studio + '/chapters/preview/storyboard-drafts/' + crypto.randomUUID()
    + '/analysis?project_id=canvas-project', {
    data: { revision: 0, source_version, scenes: [], stage: 'division' },
  })
  const rejected = await submitDivision()
  assert.equal(rejected.status(), 400, await rejected.text())
  assert.match(await rejected.text(), /工具结果回传/)
  const waiting = studio + '/chapters/preview/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const manual = await page.request.put(waiting + query, {
    data: { revision: 0, source_version, stage: 'configure', scenes: [
      { id: 'one', title: '开场', span: { start: 0, end: 3 } },
      { id: 'two', title: '承接', predecessor_id: 'one', span: { start: 3, end: 8 } },
    ] },
  })
  assert.ok(manual.ok(), await manual.text())
  const queued = await page.request.post(waiting + '/generate' + query, {
    data: { revision: (await manual.json()).data.revision, scene_ids: ['two'], request_id: crypto.randomUUID() },
  })
  assert.equal(queued.status(), 400, (await queued.text()).slice(0, 300))
  assert.match(await queued.text(), /工具结果回传/)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await restoreDivision(page, studio, 'preview')
  await button('智能划分').waitFor()
  assert.ok(await button('智能划分').isDisabled())
  await page.getByText(/工具结果回传/).waitFor()
  assert.ok(await button('手动划分').isEnabled())
  await setTools(true)
  await page.reload()
  const controls = api + '/test/runtime-controls'
  const fail = async division_failure => {
    const response = await page.request.post(controls, { data: { division_failure } })
    assert.ok(response.ok())
  }
  await page.getByText('智能划分将先补分析 1 处缺口，共用本次操作额度。', { exact: false }).first().waitFor()
  await button('查看范围').click()
  const gaps = page.getByRole('dialog', { name: '补分析范围' })
  await gaps.waitFor()
  assert.equal(await gaps.locator('p').textContent(), '1–' + (noteStart - 1) + ' · ' + scenes.join('\n'))
  await page.getByRole('dialog').filter({ hasText: '补分析范围' }).last().getByRole('button').first().click()
  assert.equal((await (await page.request.get(controls)).json()).model_invocations ?? 0, 0)
  await fail('rate-limit')
  await button('智能划分').click()
  await button('重试划分').waitFor()
  await page.getByText('智能划分将复用已有理解，无需补分析。').waitFor()
  await fail('timeout')
  await button('重试划分').click()
  await page.getByText('正在分析原文…').waitFor()
  await button('重试划分').waitFor()
  await page.getByText('划分结果未核实，重试可能重复计费').waitFor()
  await fail(null)
  const count = async () => (await (await page.request.get(controls)).json()).model_invocations
  const before = await count()
  await button('重试划分').click()
  await button('确认重试').click()
  await button('放弃候选').click()
  assert.equal(await count(), before + 1)
  assert.deepEqual((await (await page.request.get(controls)).json()).division_readings, [scenes.join('\n')])
  const reader = page.getByRole('region', { name: '完整章节原文' })
  const text = reader.getByText(/镜1 雨落/).first()
  await text.hover()
  await page.mouse.wheel(0, 160)
  await page.waitForFunction(() => [...document.querySelectorAll('*')].some(node => node.scrollTop >= 150))
  const top = (await reader.boundingBox()).y
  const passageY = (await text.boundingBox()).y
  await button('智能划分').click()
  await button('放弃候选').waitFor({ timeout: 8000 })
  assert.equal((await reader.boundingBox()).y, top)
  assert.ok(Math.abs((await text.boundingBox()).y - passageY) < 6)
  await page.getByText('5 场 · 待确认 · 全部覆盖').waitFor()
  await page.getByRole('article', { name: '场次 3', exact: true }).getByText(/待核对/).waitFor()
  await button('说明 1 条').waitFor()
  await button('放弃候选').click()
  await page.getByText('还没有场次').waitFor()
  assert.equal(await button('说明 1 条').count(), 0)
  await button('智能划分').click()
  await button('放弃候选').waitFor()
  await page.reload()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('场次列表').click()
  await button('说明 1 条').click()
  await button('说明 1 操作').click()
  await page.getByRole('menuitem', { name: '拍摄要求' }).click()
  await button('确认划分').click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('查看场次 · 第1场').waitFor()
  await page.reload()
  await button('场次划分').click()
  await button('说明 1 · 拍摄要求').click()
  await page.getByRole('article', { name: '说明 1' }).getByText(note).waitFor()
  assert.equal(await page.getByRole('article', { name: /^场次 \d+$/ }).count(), 5)
  const id = new URL(page.url()).searchParams.get('draft')
  const read = async () => (await (await page.request.get(studio + '/chapters/preview/storyboard-drafts/' + id +
    '?project_id=canvas-project')).json()).data
  const initial = await read()
  assert.deepEqual(initial.contexts[initial.scenes[0].id].division_clues, [
    { kind: 'fact', excerpt: '雨落。', summary: '雨落。' },
    { kind: 'inference', excerpt: '窗外', summary: '窗外可能有人' },
  ])
  assert.deepEqual(initial.shooting_notes[0].source_note_ids, [initial.source_notes[0].id])
  assert.deepEqual(initial.shooting_notes[0].scene_ids, [initial.scenes[0].id, initial.scenes[4].id])
  await button('重新划分').click()
  await button('放弃候选').waitFor()
  assert.equal(await button('说明 1 · 拍摄要求').count(), 1)
  await button('确认划分').click()
  await button('查看场次 · 第1场').waitFor()
  await setTools(false)
  await page.reload()
  await page.getByText(/工具结果回传/).waitFor()
  for (const name of ['批量提取对象', '生成分镜（5 场）', '提取对象']) {
    await button(name).waitFor()
    assert.ok(await button(name).isDisabled(), name)
  }
  await page.setViewportSize({ width: 280, height: 812 })
  await button('批量操作').click()
  const extract = page.getByRole('menuitem', { name: '提取对象' })
  await extract.waitFor()
  assert.ok(await extract.isDisabled())
  assert.ok(await page.getByRole('menuitem', { name: '视频模型' }).isEnabled())
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('原文与解释').click()
  await button('提炼解释').waitFor()
  assert.ok(await button('提炼解释').isDisabled())
  await setTools(true)
  const route = await page.request.patch(llm + '/providers/canvas-runtime-provider', {
    data: { base_url: api + '/test/tools' },
  })
  assert.ok(route.ok(), await route.text())
  const verify = llm + '/models/' + settings.default_text_model_id + '/capability-verifications'
  assert.deepEqual((await (await page.request.get(verify)).json()).data, [])
  const result = await page.request.post(verify, { data: { capability: 'tool_calling' } })
  assert.equal((await result.json()).data.reason, 'tool_result_not_used')
  // 数据库时间戳按秒存储，将明确失败和后续临时失败分开。
  await page.waitForTimeout(1100)
  // 临时失败即使占满历史列表，也不得冲掉明确不支持的结论。
  await page.request.post(controls, { data: { probe_unavailable: true } })
  for (let index = 0; index < 50; index++) {
    const temporary = await page.request.post(verify, { data: { capability: 'tool_calling' } })
    assert.equal((await temporary.json()).data.reason, 'request_failed')
  }
  const history = (await (await page.request.get(verify)).json()).data
  assert.equal(history.length, 50)
  assert.ok(history.every(record => record.reason === 'request_failed'))
  const refused = await submitDivision()
  assert.equal(refused.status(), 400, await refused.text())
  assert.match(await refused.text(), /未通过工具调用/)
  await page.reload()
  await page.getByText(/未通过工具调用/).waitFor()
  assert.ok(await button('批量提取对象').isDisabled())
  assert.equal((await (await page.request.get(controls)).json()).tool_probes, 52)
  const current = await read()
  assert.deepEqual(current.source_notes, initial.source_notes)
  assert.deepEqual(current.scenes, initial.scenes)
} finally {
  await cleanup()
}
