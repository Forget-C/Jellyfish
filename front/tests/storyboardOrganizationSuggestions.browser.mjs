import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const directory = process.env.JELLYFISH_BROWSER_OUTPUT
for (const unconfirmed of [true, false]) {
  if (directory) process.env.JELLYFISH_BROWSER_OUTPUT = join(directory, unconfirmed ? 'members' : 'suggestions')
  const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
    prefix: 'jellyfish-suggestions-', port: 4834, apiPort: 8834, env: { CANVAS_TEST_CONTEXT: '1' },
  })
  try {
    await verify({ api, studio, origin, device, output }, unconfirmed)
  } finally {
    await cleanup()
  }
}

async function verify({ api, studio, origin, device, output }, unconfirmed) {
  const page = await device({ hasTouch: true, reducedMotion: "reduce", viewport: { width: 1440, height: 900 } })
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const chapter = unconfirmed ? 'unconfirmed' : 'suggestions'
  const path = studio + '/chapters/' + chapter + '/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send, headers } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const sources = Object.fromEntries(['老李', '李医生', '李师傅', '老周', '周师傅'].map((name, index) => {
    const excerpt = name + (index < 3 ? '左眉有疤' : '手持金色奖杯') + '。'
    return ['甲组。' + excerpt, [{ kind: 'character', name, excerpt, description: name + '站在台前' }]]
  }))
  const texts = Object.keys(sources)
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'empty' })
  const raw = texts.join('')
  await send(studio + '/chapters', { id: chapter, project_id: project, title: '交接', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcde'[i], title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（5 场）').click()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  await until(async () => (await calls()).organization_calls?.length === 1)
  const overview = () => send(path + '/cross-scene-objects' + query)
  await until(async () => (await overview()).report)
  const original = await overview()
  const saved = unconfirmed ? null : await send(path + '/cross-scene-objects' + query, { revision: original.revision,
    decisions: Object.fromEntries(original.items.map(item => [item.candidate.id,
      { story_id: item.candidate.id, task_id: item.task_id }])) })
  await controls({ report_mode: 'pairs' })
  await page.reload()
  await button('全场对象管理').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report?.id !== original.report.id)
  if (unconfirmed) {
    const organized = await overview()
    const story = organized.items[0].story_id
    assert.ok(story && organized.items[3].story_id !== story)
    const first = organized.items[0]
    const confirmed = await send(path + '/cross-scene-objects' + query, { revision: organized.revision,
      decisions: { [first.candidate.id]: { story_id: story, task_id: first.task_id } } })
    const renamed = await send(path + '/story-names/' + story + query, { revision: confirmed.revision, name: '李主任' }, 'PATCH')
    const plan = (await overview()).undo
    assert.deepEqual([plan.count, plan.skipped], [1, 2])
    await send(path + '/undo-organization' + query, { id: plan.id, revision: renamed.revision, expected_impact: {} })
    const restored = await overview()
    assert.deepEqual(restored.items.slice(3), original.items.slice(3))
    assert.equal((await send(path + query)).story_names[story], '李主任')
    return
  }
  const sizes = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [1024, 440], [390, 844], [375, 768], [767, 800], [768, 800], [683, 384]]
  for (const locale of ['en-US', 'zh-CN']) for (const theme of ['solid', 'mist']) {
    const en = locale === 'en-US'
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await page.reload()
    const trigger = button(en ? 'Latest report' : '最近整理报告')
    await trigger.press('Enter')
    const region = page.getByRole('region', { name: en ? 'Latest report' : '最近整理报告' })
    await region.waitFor()
    for (const [width, height] of sizes) {
      const key = [locale, theme, width, height].join('-')
      await page.setViewportSize({ width, height })
      await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))))
      const rect = await region.boundingBox()
      assert.ok(rect.x >= 0 && rect.x + rect.width <= width + 1 && rect.y + rect.height <= height + 1, key)
      assert.ok(await region.evaluate(node => node.scrollWidth <= node.clientWidth + 1), key)
      const last = region.getByRole('checkbox').last()
      await last.scrollIntoViewIfNeeded()
      await last.tap()
      await button(en ? 'Apply suggestions (2)' : '应用建议（2）').waitFor()
      await last.tap()
      await page.screenshot({ path: join(output, key + '-report.jpg'), quality: 76, animations: 'disabled' })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await button(en ? 'Return to object' : '返回对象').press('Enter')
    await trigger.waitFor()
    await page.waitForFunction(() => document.activeElement?.matches('button'))
    assert.ok(await trigger.evaluate(node => document.activeElement === node))
  }
  await button('最近整理报告').click()
  const report = page.getByRole('region', { name: '最近整理报告' })
  const checked = report.getByRole('checkbox', { checked: true })
  assert.equal(await checked.count(), 3)
  await checked.first().uncheck()
  assert.equal(await checked.count(), 1)
  await report.getByRole('checkbox').first().check()
  assert.equal(await checked.count(), 3)
  await checked.last().uncheck()
  await button('返回对象').click()
  assert.deepEqual((await send(path + query)).contexts, saved.contexts)
  await button('最近整理报告').click()
  await checked.first().uncheck()
  const keep = page.waitForResponse(response => response.url().includes('/cross-scene-objects') && response.request().method() === 'POST')
  await button('保持独立（1）').click()
  assert.equal((await keep).status(), 200)
  const separate = await overview()
  assert.equal(separate.report.entries.filter(item => item.reason === 'suggestion').length, 2)
  assert.notEqual(separate.items[3].story_id, separate.items[4].story_id)
  await page.reload()
  await button('最近整理报告').click()
  await report.getByText('已决定保持独立', { exact: true }).waitFor()
  const submit = page.waitForRequest(req => req.url().includes('/cross-scene-objects') && req.method() === 'POST')
  await button('应用建议（2）').click()
  const applied = (await submit).postDataJSON()
  await until(async () => (await overview()).revision > separate.revision)
  await page.reload()
  const after = await overview()
  assert.ok(after.items.every(item => item.adopted))
  assert.equal(after.items[0].story_id, after.items[1].story_id)
  assert.notEqual(after.items[3].story_id, after.items[4].story_id)
  const rejected = await page.request.post(path + '/cross-scene-objects' + query, {
    headers: headers(), data: { ...applied, revision: after.revision },
  })
  assert.equal(rejected.status(), 409)
  assert.deepEqual((await overview()).items, after.items)
  const member = after.items[1].candidate.id
  await send(path + '/context' + query, { revision: after.revision, scope: 'object', scene_id: 'b',
    object_action: 'refresh', object_id: member, choices: { [member]: null }, object_description: '人工保留' }, 'PUT')
  const plan = (await overview()).undo
  assert.deepEqual([plan.count, plan.skipped, plan.reasons.dependency], [0, 2, 1])
  await page.reload()
  await button('最近整理报告').click()
  await button('返回对象').click()
  // 新提案把两人都连到同一第三方，不能通过共同锚点恢复已拒绝的关系。
  await controls({ sample_division: { scenes: [] } })
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report?.id !== after.report.id)
  const complete = await overview()
  assert.notEqual(complete.items[3].story_id, complete.items[4].story_id)
  assert.ok(!complete.report.entries.some(item => item.reason === 'suggestion' && item.scene === 'e'))
  await controls({ sample_division: null })
  await send(path + '/context' + query, { revision: complete.revision, scene_id: 'd', scope: 'shared_notes',
    shooting_notes: [{ id: 'award', text: '老周就是颁奖现场的周师傅', choice: 'adopt', scene_ids: ['d', 'e'] }] }, 'PUT')
  await page.reload()
  await button('归属依据有变化').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report?.id !== complete.report.id)
  const reconsidered = await overview()
  assert.notEqual(reconsidered.items[3].story_id, reconsidered.items[4].story_id)
  await page.reload()
  await button('最近整理报告').click()
  await button('应用建议（1）').click()
  await until(async () => (await overview()).revision > reconsidered.revision)
  const accepted = await overview()
  assert.equal(accepted.items[3].story_id, accepted.items[4].story_id)
  assert.deepEqual(after.items.map(item => [item.candidate, item.image_file_id]), original.items.map(item => [item.candidate, item.image_file_id]))
}
