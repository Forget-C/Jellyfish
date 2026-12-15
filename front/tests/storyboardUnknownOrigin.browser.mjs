import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 合法原文、身份与选图均可读取，但未留提取任务或人工归属记录。
const fixture = await browserOutput('jellyfish-unknown-origin-') + '/draft.json'
const id = crypto.randomUUID().replaceAll('-', '')
const excerpt = '林渡提箱。'
const scenes = ['a', 'b'].map((scene, i) => ({
  id: scene, title: '地点' + i, span: { start: i * excerpt.length, end: (i + 1) * excerpt.length },
}))
await writeFile(fixture, JSON.stringify({ id, revision: 1, scenes, raw_text: excerpt.repeat(2), tasks: [],
  contexts: Object.fromEntries(scenes.map(scene => [scene.id, { objects: [{
    id: scene.id, kind: 'character', name: '林渡', description: '旧称呼', excerpt, span: scene.span,
    asset_id: 'costume-character', image_file_id: 'costume-image',
  }] }])),
}))
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-unknown-origin-', port: 5817, apiPort: 9817, env: {
    CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_TEST_LEGACY_COPY: fixture,
  },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const path = studio + '/chapters/planning/storyboard-drafts/' + id
  const overview = () => send(path + '/cross-scene-objects?project_id=canvas-project')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=planning&draft=' + id + '&step=configure')
  const press = name => page.getByRole('button', { name, exact: true }).click({ timeout: 15000 })
  await press('全场对象管理')
  const before = await overview()
  await press('重新整理')
  await press('开始整理')
  await page.getByRole('button', { name: '最近整理报告', exact: true }).waitFor({ timeout: 10000 })
  await page.reload()
  const after = await overview()
  assert.deepEqual(after.items, before.items)
  assert.ok(after.report.entries.some(entry => entry.reason === 'suggestion' && entry.target === 'a'))
} finally {
  await cleanup()
}
