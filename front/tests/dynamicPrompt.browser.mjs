import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-dynamic-prompt-', port: 19331, apiPort: 18331, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const clip = { id: 'clip', type: 'model.video', model_id: 'story-video-model', prompt: { segments: [{ id: 'body', kind: 'text', text: '近景。转身。' }] } }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document: { ...document, design_requirements: { cinematography: '近景。' }, cards: [...document.cards, clip] } }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
    await page.locator('article[data-card-id="clip"]').click()
  }
  const preview = page.getByRole('dialog', { name: '完整执行提示词' })
  const view = async () => {
    await button('提示词操作').click()
    await page.getByRole('menuitem', { name: '查看完整执行提示词' }).click()
  }
  await open()
  await button('编辑提示词').click()
  await page.getByRole('textbox', { name: '模型正文' }).press('Home')
  await button('插入动态要求').click({ timeout: 4000 })
  await page.getByRole('menuitem', { name: '摄影' }).click()
  await button('保存修改').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const update = async design_requirements => {
    const saved = await send(path)
    await send(path, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: { ...saved.document, design_requirements } }, 'PUT')
    await open()
  }
  await update({ cinematography: '逆光。' })
  await view()
  await preview.getByText(/逆光。近景。转身。/).first().waitFor()
  await preview.getByText(/画布共同要求.*摄影/).first().waitFor()
  await preview.getByRole('button', { name: /Close|关闭/ }).click()
  await button('预检运行').click()
  await page.getByRole('dialog', { name: '运行预检' }).getByText(/逆光。近景。转身。/).first().waitFor()
  await button('返回画布').click()
  const current = await send(path)
  const video = current.document.cards.find(card => card.id === 'clip')
  const [dynamic, ...body] = video.prompt.segments
  assert.equal(dynamic.parameters.role, 'cinematography')
  video.prompt.segments = [...body, dynamic, { ...dynamic, id: 'emphasis' }]
  await send(path, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
  await open()
  await view()
  await preview.getByText(/近景。转身。逆光。逆光。/).first().waitFor()
  await preview.getByText(/重复引用共同要求/).first().waitFor()
  await preview.getByRole('button', { name: /Close|关闭/ }).click()
  await update({})
  await view()
  await preview.getByText(/第 2 段.*动态要求已失效/).first().waitFor()
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Dynamic prompt passed', id)
} finally {
  await cleanup()
}
