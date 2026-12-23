import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '青年林渡进门。林渡转身。另一个人是谁故意不说明。'
const identities = [{ unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '进门者',
  role_questions: [{ unit: 1, excerpt: '林渡转身', reason: '阶段不明' }] }]
const references = [{ excerpt: '另一个人', role: '主体', reason: '原文留白', targets: [],
  origin: '原文明示', evidence: ['另一个人是谁故意不说明'], certainty: '有意留白' }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-handoff-', port: 15146, apiPort: 18146,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('原依据')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 1').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  await button('另一个人【有意留白】').press('Escape')
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const path = studio + '/chapters/' + (await (await created).json()).data.id
  const old = await send(path)
  await page.goto(url)
  await button(/原依据 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('确认本章').click()
  await page.getByRole('checkbox', { name: /身份.*林渡.*章内生效/ }).check()
  await button('确认所选到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const current = await send(path)
  const history = await send(path + '/history')
  execFileSync(process.env.CANVAS_TEST_PYTHON || 'python3', ['-c', `
import json, sys
from app.services.chapters.handoff import chapter_handoff
old, current = json.load(sys.stdin)
source, = old['understanding']['references']
needs = [(source, '保留留白')]
assert not chapter_handoff(old, '生成剧本', references=needs).gaps
waiting = chapter_handoff(current, '纯文字分镜', adopted=old, references=needs)
assert waiting.gaps and waiting.can_confirm
assert not chapter_handoff(current, '专业拍摄设计', adopted=current, references=needs).gaps
`], { cwd: new URL('../../backend/', import.meta.url), input: JSON.stringify([old, current]) })
  assert.deepEqual(await send(path + '/history'), history)
  assert.deepEqual(await send(path), current)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
} finally {
  await cleanup()
}
