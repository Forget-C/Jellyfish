import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-design-changes-', port: 19332, apiPort: 18332, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const design = async () => {
    await button('更多操作').click()
    await button('专业设计').click()
  }
  await design()
  await button('提为共同要求').click({timeout: 4000})
  await page.getByText('转身。', {exact:true}).click()
  await button('预览影响').click()
  await page.getByText('clip · 1 · 动态输入').waitFor()
  await button('暂缓核对').click()
  const save = async () => {
    await button('完成').click()
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  }
  await button('采用设计').click()
  await save()
  await open()
  await view()
  await preview.getByText(/转身。近景。转身。/).first().waitFor()
  await preview.getByRole('button', { name: /Close|关闭/ }).click()
  await design()
  await button('确认更新').click()
  await page.getByLabel('设计要求').fill('逆光。')
  await button('预览影响').click()
  await button('保留原文').click()
  await button('采用设计').click()
  await save()
  await open()
  await button('预检运行').click()
  await page.getByRole('dialog', { name: '运行预检' }).getByText(/转身。近景。转身。/).first().waitFor()
  const current = await send(path)
  assert.equal(current.document.design_requirements.cinematography, '逆光。')
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Design changes passed', id)
} finally { await cleanup() }
