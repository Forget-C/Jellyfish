import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { closeCanvasDetails, openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'design-scopes-', port: 19307, apiPort: 18307, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const subject = user => send(controls, { subject: ['default', user] })
  await subject('admin')
  const chapter = await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '试拍', index: 1, raw_text: '' })
  const path = studio + '/chapters/' + chapter.id
  const before = await send(path)
  assert.equal(before.canvas_count, 0)
  assert.equal(before.undelivered_count, 0)
  const row = (view, index) => view.getByRole('row').filter({
    has: view.getByRole('button', { name: index + '. 试拍 · 编辑章节', exact: true }),
  })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await row(page, 1).getByText('0 张画布', { exact: true }).waitFor()
  await row(page, 1).getByRole('button', { name: '画布', exact: true }).click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await page.waitForURL(/projects\/canvas-project\/chapters\/trial\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  const read = () => send(studio + '/generation-canvases/' + id + '?project_id=canvas-project')
  for (const title of ['开门','关门']) {
    await openCardList(page, '设计与验收')
    await page.getByRole('navigation', { name: '添加卡片' }).getByRole('button', { name: '镜头卡', exact: true }).click()
    await page.locator('[data-card-id][data-selected="true"]').press('Enter')
    await button('编辑镜头名称').click()
    const name = page.getByRole('textbox', { name: '镜头名称', exact: true })
    await name.fill(title)
    await name.press('Enter')
    await button('关闭详情').click()
  }
  await button('更多操作').click()
  await button('专业设计').click({ timeout: 4000 })
  const input = page.getByRole('textbox', { name: '设计要求' })
  const preview = async (text, expected) => {
    await input.fill(text)
    await button('预览影响').click()
    assert.equal(await page.getByLabel('影响镜头').innerText(), expected)
  }
  await preview('侧光', '开门、关门')
  await button('采用设计').click()
  await button('关门 · 局部例外').click()
  await preview('逆光', '关门')
  await button('采用设计').click()
  await button('画布共同要求').click()
  await preview('柔光', '开门')
  await button('取消预览').click()
  assert.equal(await input.inputValue(), '侧光')
  await preview('柔光', '开门')
  await button('采用设计').click()
  await input.fill('柔光')
  assert.ok(await button('预览影响').isDisabled())
  await button('完成').click()
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const saved = await read()
  assert.deepEqual(saved.document.design_requirements, { cinematography: '柔光' })
  const shot = saved.document.cards.find(c => c.name === '关门')
  assert.deepEqual(shot.design_exceptions, { cinematography: '逆光' })
  for (const invalid of [{ unknown: '文字' }, { cinematography: '   ' }]) {
    const response = await page.request.put(studio + '/generation-canvases/' + id + '?project_id=canvas-project', {
      data: { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: { ...saved.document, design_requirements: invalid } },
    })
    assert.equal(response.status(), 422)
  }
  const open = saved.document.cards.find(c => c.name === '开门')
  const scene = { scene_id: 'hall', card_id: 'scene', title: '门厅', start: 0, end: 2, task_id: null, shot_ids: [open.shot_id] }
  const image = { id: 'image', type: 'model.image', prompt: { segments: [{ id: 'p', kind: 'text', text: '门上有把手' }] } }
  await send(studio + '/generation-canvases/' + id + '?project_id=canvas-project', {
    request_id: crypto.randomUUID(), expected_revision: saved.revision, document: {
      ...saved.document,
      cards: [...saved.document.cards.map(c => c.id === open.id ? {
        ...c, productions: [{ model_card_id: 'image', role: 'image' }],
      } : c), { id: 'scene', type: 'content.text', text: '门厅' }, image],
      storyboard: { mode: 'complete', task_id: null, source_version: 'trial', origins: {}, objects: [], scenes: [scene],
        shots: [{ shot_id: open.shot_id, card_id: open.id, group_id: 'hall', object_ids: [], model_card_ids: [] }] },
    },
  }, 'PUT')
  await page.reload()
  await page.locator('[data-card-id="image"]').waitFor()
  await button('更多操作').click()
  await button('专业设计').click()
  for (const [label, text] of [['场次 · 门厅', '傍晚'], ['开门 · 本镜安排', '平视'], ['画布共同要求', '侧光']]) {
    await button(label).click()
    await preview(text, '开门')
    await button('采用设计').click()
    assert.ok(await button('预览影响').isDisabled())
    assert.equal(await page.getByLabel('影响镜头').count(), 0)
  }
  await button('完成').click()
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const final = await read()
  assert.deepEqual(final.document.cards.find(c => c.id === 'image').prompt.segments[0].text, '门上有把手')
  await subject('reader')
  const reader = await device()
  const { send: get } = storyboardRequests(reader, controls)
  await reader.goto(page.url())
  for (const key of ['scene', open.id, 'image']) {
    await reader.locator('[data-card-id="' + key + '"]').press('Enter')
    for (const source of ['画布共同要求 · 侧光', '门厅 · 傍晚', '本镜安排 · 平视']) {
      await reader.getByText('摄影 · ' + source, { exact: true }).waitFor()
    }
    await closeCanvasDetails(reader)
  }
  await reader.locator('[data-card-id="' + shot.id + '"]').press('Enter')
  await reader.getByText('摄影 · 局部例外 · 逆光', { exact: true }).waitFor()
  assert.deepEqual((await get(studio + '/generation-canvases/' + id + '?project_id=canvas-project')).document, final.document)
  const receipts = await get(controls)
  for (const key of ['calls','check_calls','media_calls']) assert.deepEqual(receipts[key], [])
  console.log('Design scopes passed', id)
} finally { await cleanup() }
