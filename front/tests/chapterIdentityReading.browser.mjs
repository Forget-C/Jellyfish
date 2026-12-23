import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '镜号\t动作\n01\t医生不能露脸。\n场记：医生就是林渡。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-identity-', port: 15110, apiPort: 18110,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [{
    unit: 3, excerpt: '医生就是林渡', name: '林渡', attributes: { kind: 'person' }, reason: '场记明示姓名',
  }] }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 1').click({ timeout: 12000 })
  await page.getByText(/林渡.*人物.*医生就是林渡.*场记明示姓名/).first().waitFor({ timeout: 3000 })
  await button('关闭清单').click()
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 1)
  assert.deepEqual(JSON.parse(controls.analysis_calls[0]).units.map(row => row.text), raw.split('\n'))
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  assert.equal(saved.source_identities.length, 0)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/初判短章 · 编辑章节/).click()
  await button('自动身份 1').click({ timeout: 5000 })
} finally {
  await cleanup()
}
