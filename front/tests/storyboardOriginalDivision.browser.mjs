import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-original-division-', port: 4942, apiPort: 8942,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const count = async () => (await (await page.request.get(api + '/test/runtime-controls')).json()).model_invocations
  const before = await count()
  const first = '场09B 镜03 🌙雨落。\n镜01 门开。'
  const second = '场02 镜07 风停。'
  const note = '场记：杯仍在手'
  const raw_text = [first, second, note].join('\n')
  const source_classifications = ['场09B', '镜03', '镜01', '场02', '镜07', note].map((excerpt, i) => {
    const start = Array.from(raw_text.slice(0, raw_text.indexOf(excerpt))).length
    return { id: 'label' + i, start, end: start + excerpt.length, excerpt, ...(excerpt === note
      ? { category: '连续性说明' }
      : { category: '剧本结构', marker: excerpt.startsWith('镜') ? '镜号' : '场号' }) }
  })
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'original', project_id: 'canvas-project', title: '雨夜', index: 1, raw_text, source_classifications },
  })
  assert.ok(response.ok(), await response.text())
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await page.getByText('2 场 · 待确认 · 全部覆盖').waitFor({ timeout: 4000 })
  await button('说明 1 条').waitFor()
  await button('场次 1 操作').click()
  await page.getByRole('menuitem', { name: '编辑场次名称' }).click()
  await page.getByLabel('场次名称', { exact: true }).fill('开场')
  await button('确认划分').click()
  await button('查看场次 · 开场').waitFor()
  await page.reload()
  await button('查看场次 · 开场').waitFor()
  await button('场次划分').click()
  await button('定位场次 1 原文').getByText('场09B · 镜03 · 镜01', { exact: true }).waitFor()
  const id = new URL(page.url()).searchParams.get('draft')
  const draft = (await (await page.request.get(studio + '/chapters/original/storyboard-drafts/' + id +
    '?project_id=canvas-project')).json()).data
  const excerpt = ({ span }) => Array.from(draft.raw_text).slice(span.start, span.end).join('')
  assert.deepEqual(draft.scenes.map(excerpt), [first, second])
  assert.deepEqual(draft.source_notes.map(excerpt), [note])
  assert.equal(draft.source_notes[0].category, 'continuity')
  const openRaw = async raw_text => {
    const update = await page.request.patch(studio + '/chapters/original', { data: { expected_basis_version: (await (await page.request.get(studio + '/chapters/original')).json()).data.basis_version, raw_text, source_classifications: [] } })
    assert.ok(update.ok(), await update.text())
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await button('画布').click()
    await button('新建画布').click()
    await page.getByRole('menuitem', { name: '生成分镜' }).click()
    await button('手动划分').waitFor()
    await button('智能划分').and(page.locator(':enabled')).waitFor()
  }
  await openRaw('场记：第1场延续镜03。\n跨集说明：第二场后才揭面。')
  assert.equal(await button('沿用原稿').count(), 0)
  await openRaw('第1场｜🌙雨夜。镜03 门开。镜02 风停。\n第2场｜白天。镜04 门关。\n场记：杯仍在手')
  await button('沿用原稿').click({ timeout: 3000 })
  await page.getByText('2 场 · 待确认 · 全部覆盖').waitFor()
  await button('定位场次 1 原文').getByText('第1场 · 镜03 · 镜02', { exact: true }).waitFor()
  await button('说明 1 条').waitFor()
  assert.equal(await count(), before)
} finally {
  await cleanup()
}
