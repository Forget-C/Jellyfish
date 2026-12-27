import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-delivery-scope-', port: 5135, apiPort: 9135,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    const body = await response.json()
    return url === controls ? body : body.data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const base = chapters + '/planning/storyboard-drafts/'
  const query = '?project_id=canvas-project'
  const parts = ['甲组。守卫巡逻。', '阿青进门。', '乙组。路人。']
  const raw = parts.join('') + '场记：守卫留守。'
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '交付', index: 0, raw_text: raw })
  await send(controls, { storyboard_release: 100 })
  for (const all of [false, true]) {
    const path = base + crypto.randomUUID()
    const name = all ? '全部交付' : '部分交付'
    let end = 0
    let draft = await send(path + query, { revision: 0, stage: 'configure', name,
      source_version: createHash('sha256').update(raw).digest('hex'),
      source_notes: [{ id: 'duty', category: 'continuity', span: { start: parts.join('').length, end: raw.length } },
        { id: 'inline', category: 'shooting', span: { start: 0, end: 3 } }],
      scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
        selected: all || i !== 2, span: { start: end, end: end += part.length } })) }, 'PUT')
    draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'shared_notes', scene_id: 's0',
      shooting_notes: [{ id: 'guard', text: '守卫留守', source_note_ids: ['duty'], scene_ids: ['s0'] }] }, 'PUT')
    for (const [scene_id, object_name] of [['s0', '守卫'], ['s0', '店主'], ['s2', '路人']]) {
      draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'object',
        scene_id, object_action: 'add', object_id: 'member', object_kind: 'character', object_name,
        object_description: object_name + '穿黑衣', expected_impact: draft.object_impact,
        choices: { member: object_name === '店主' ? 'costume-character' : null },
        expected_images: object_name === '店主' ? { member: 'costume-image' } : {},
      }, 'PUT')
    }
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText(name, { exact: true }).click()
    await button('生成分镜（' + (all ? 3 : 2) + ' 场）').click()
    await button('创建画布').waitFor()
    const address = page.url()
    const ready = await send(path + query)
    const before = await send(controls)
    await button('创建画布').click()
    await page.waitForURL('**/canvases/' + ready.canvas_id)
    await page.goto(address)
    await page.waitForURL('**/canvases/' + ready.canvas_id)
    const { document } = await send(studio + '/generation-canvases/' + ready.canvas_id + query)
    const { shots, objects } = document.storyboard
    const [guard, owner] = ready.contexts.s0.objects
    assert.deepEqual(document.storyboard.source_notes, ready.source_notes)
    const first = document.storyboard.scenes[0]
    assert.deepEqual(first.shooting_notes, ready.runs.find(row => row.scene_id === 's0').shooting_notes)
    assert.equal(first.grouping_sources[0].id, guard.id)
    assert.equal(document.storyboard.scenes[1].shooting_notes?.length ?? 0, 0)
    assert.equal(document.cards.filter(card => card.text === '场记：守卫留守。').length, 0)
    await button('画布成果').click()
    await button('设计预览').click()
    await button('当前场次').click()
    const preview = page.getByRole('region', { name: '设计预览' })
    assert.equal(await preview.getByRole('heading').count(), first.shot_ids.length)
    assert.ok((await preview.locator('article').first().innerText()).includes(first.title))
    await button('全画布').click()
    assert.equal(await preview.getByRole('heading').count(), shots.length)
    await button('画布成果').click()
    const scene = page.locator('[data-card-id="' + first.card_id + '"]')
    await scene.getByRole('button', { name: '引用', exact: true }).press('Enter')
    const source = page.getByRole('dialog', { name: '卡片引用' })
    await source.getByText(/拍摄要求.*1–3/).waitFor()
    await source.getByText(/连续性说明.*场记：守卫留守/).waitFor()
    await source.getByText(/拍摄解释.*守卫留守/).waitFor()
    await source.getByText(/归组依据.*守卫/).waitFor()
    const passer = ready.contexts.s2.objects[0]
    assert.deepEqual(objects.map(row => row.object_id), [guard.id, owner.id, ...(all ? [passer.id] : [])])
    assert.deepEqual(shots.map(row => row.object_ids), [[guard.id], [], ...(all ? [[passer.id]] : [])])
    const reference = document.cards.find(card => card.id === objects[1].reference_card_id)
    assert.equal(reference.image_binding.file_id, 'costume-image')
    assert.ok(document.cards.some(card => card.type === 'content.basis' && card.text === raw))
    assert.ok(!document.cards.some(card => card.name === '阿青'))
    const after = await send(controls)
    assert.deepEqual(after.group_designs, before.group_designs)
    assert.deepEqual(after.organization_calls, before.organization_calls)
    assert.deepEqual(after.media_calls, [])
  }
} finally { await cleanup() }
