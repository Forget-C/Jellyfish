import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡和周宁进屋。他拿走自己的手机，桌上有灯。来者停步。'
const quote = excerpt => ({ start: raw.indexOf(excerpt), end: raw.indexOf(excerpt) + excerpt.length, excerpt })
const people = ['林渡', '周宁'].map(name => ({
  id: name, name, ...quote(name), source: 'manual', mentioned_only: false,
}))
const ref = { ...quote('他'), targets: ['林渡', '周宁'], certainty: '多候选',
  reason: '两人同时进屋', evidence: [quote('林渡和周宁进屋')] }
people[0].references = [ref, { ...quote('来者'), targets: [], certainty: '未知', reason: '没看清' }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reference-use-', port: 15130, apiPort: 18130,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: '{}' },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const tasks = []
  page.on('request', req => { if (req.method() === 'POST' && req.url().includes('/tasks')) tasks.push(req.url()) })
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('关键所指')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  const check = async (label, expected) => {
    await send(chapter, { source_identities: people }, 'PATCH')
    const saved = await send(chapter)
    assert.equal(saved.raw_text, raw)
    assert.deepEqual(saved.source_identities[0].references[0], ref)
    assert.ok(!saved.understanding.events?.length)
    const uses = [[quote('他'), '唯一主体'], [quote('桌上有灯'), '独立原句'], [quote('来者'), '身份']]
    const result = execFileSync(process.env.CANVAS_TEST_PYTHON || 'python3', ['-c', `
import json, sys
from app.services.chapters.reference_use import reference_use
chapter, uses = json.load(sys.stdin)
print(json.dumps([reference_use(chapter, *use).status for use in uses]))
`], { cwd: new URL('../../backend/', import.meta.url), input: JSON.stringify([saved, uses]) })
    assert.deepEqual(JSON.parse(result), [expected, '可用', '依赖未决'])
    await page.goto(url)
    await button(/关键所指 · 编辑章节/).click()
    await button('故事理解').click()
    await button('故事身份').click()
    await button('展开指代注解').click()
    await button(label).waitFor()
    await button('来者【未知】').waitFor()
    await page.keyboard.press('Escape')
  }
  await check('他【多候选·林渡或周宁】', '依赖未决')
  delete ref.certainty
  ref.targets = ['林渡']
  ref.reason = '作者明确是林渡'
  await check('他【林渡】', '可用')
  assert.deepEqual(tasks, [])
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal((controls.analysis_calls ?? []).length, 0)
} finally {
  await cleanup()
}
