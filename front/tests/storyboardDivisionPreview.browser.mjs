import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-division-preview-', port: 4892, apiPort: 8892,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const scenes = Array.from({ length: 5 }, (_, i) =>
    `第${i + 1}场｜雨夜。镜${3*i+1} 雨落。镜${3*i+2} 旁白中浮现童年回忆。镜${3*i+3} 镜头推向窗外。${'屋外雨声渐弱。'.repeat(35)}`)
  const note = '场记衔接说明：雨伞始终留在门口。'
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'preview', project_id: 'canvas-project', title: '雨夜', index: 1, raw_text: [...scenes, note].join('\n') },
  })
  assert.ok(response.ok(), await response.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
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
  await button('重新划分').click()
  await button('放弃候选').waitFor()
  assert.equal(await button('说明 1 · 拍摄要求').count(), 1)
  await button('确认划分').click()
  await button('查看场次 · 第1场').waitFor()
  await page.reload()
  const current = await read()
  assert.deepEqual(current.source_notes, initial.source_notes)
  assert.deepEqual(current.scenes, initial.scenes)
} finally {
  await cleanup()
}
