import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, output, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'legacy-facts-', port: 26252, apiPort: 26352,
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_LEGACY_CHAPTERS: 'facts' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const endpoint = studio + '/chapters/legacy'
  const read = () => send(endpoint)
  const history = () => send(endpoint + '/history')
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const source = await read()
  const query = '?project_id=canvas-project'
  const plan = endpoint + '/storyboard-drafts/' + crypto.randomUUID() + query
  await send(plan, { stage: 'configure', name: '旧渡口方案', revision: 0,
    source_version: createHash('sha256').update(source.raw_text).digest('hex'),
    scenes: [{ id: 'dock', title: '原稿落座', selected: true,
      span: { start: 0, end: source.raw_text.length } }],
  }, 'PUT')
  const initialPlan = await send(plan)
  const { id } = await send(endpoint + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const canvas = origin + '/projects/canvas-project/chapters/legacy/canvases/' + id
  const readDocument = async () => (await send(studio + '/generation-canvases/' + id + query)).document
  const script = '场一 渡口 日 外\n林渡落座。\n林渡：等船。'
  const text = page.getByRole('textbox', { name: '文本内容', exact: true })
  await page.goto(canvas)
  await openCardList(page)
  await button('文本卡').click()
  await text.fill(script)
  const clip = output + '/dock.mp4'
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=1',
    '-c:v', 'libx264', '-y', clip])
  await openCardList(page)
  await button('视频卡').click()
  const media = page.getByRole('complementary', { name: '视频内容卡', exact: true })
  await media.getByLabel('上传媒体文件').setInputFiles(clip)
  await media.locator('video').waitFor()
  await button('保存画布').click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  const saved = await readDocument()
  const original = await read()
  const [record] = await history()
  const old = await send(endpoint + '/fact-use?use=saved&event=0&purpose=action')
  assert.equal(old.status, '无匹配')
  assert.deepEqual(old.sources, [])
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/旧渡口 · 编辑章节/).click()
  // 粘贴原文或改回原值都不能选中另一条同文历史。
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(value => navigator.clipboard.writeText(value), source.raw_text)
  await raw.selectText()
  await page.keyboard.press('ControlOrMeta+v')
  assert.equal(await raw.inputValue(), source.raw_text)
  await raw.fill(record.raw_text)
  assert.equal(await page.getByRole('textbox', { name: '章节名称' }).inputValue(), original.title)
  await raw.fill(source.raw_text)
  assert.deepEqual(await read(), original)
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + record.id + ' ·')).click()
  await button('整条恢复到草稿').click()
  await button('整条恢复到草稿').waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), '林渡递出铜表。')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  // 模拟同一用户在旧版本暂存的恢复副本，正文保留，判断须按当前历史重新取回。
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.endsWith(':edit:legacy'))
    const draft = JSON.parse(localStorage.getItem(key))
    delete draft.restore.understanding.fact_waits
    draft.restore.understanding.events = [{ action: '递出', excerpt: draft.raw, start: 0, end: 7,
      is_fact: true, participants: [{ name: '林渡', role: '递交者' }] }]
    localStorage.setItem(key, JSON.stringify(draft))
  })
  await page.reload()
  assert.equal(await raw.inputValue(), record.raw_text)
  await button('故事理解').click()
  await button('剧情事实').click()
  await page.getByText(/旧版判断需重新核对/).first().waitFor({ timeout: 5000 })
  assert.deepEqual(await read(), original)
  assert.deepEqual(await history(), [record])
  await button('保存').click()
  await button('确认保存原文').click()
  await page.getByText('章节已保存').waitFor()
  const current = await read()
  assert.equal(current.condensed_text, '交表')
  assert.deepEqual(current.manual_decisions, [{ reason: '保留旧名', identity: 'lin' }])
  assert.deepEqual(current.understanding.fact_waits.map(item => item.need), ['行动', '关系'])
  assert.deepEqual(current.understanding.relations, [])
  assert.deepEqual(current.understanding.events, [])
  assert.deepEqual((await history()).slice(1), [record])
  await send(controls, { subject: ['default', 'reader'] })
  await assert.rejects(send(endpoint, { restore_record_id: record.id }, 'PATCH'), /403/)
  assert.deepEqual(await read(), current)
  await send(controls, { subject: ['default', 'admin'] })
  const reopened = await send(plan)
  assert.deepEqual(reopened.scenes, initialPlan.scenes)
  assert.deepEqual(reopened.adopted_understanding, initialPlan.adopted_understanding)
  assert.deepEqual(await readDocument(), saved)
  await page.goto(canvas)
  await page.getByText('章节原文已变化，画布仍使用创建时的原文。').waitFor()
  const open = async type => {
    const card = saved.cards.find(card => card.type === type)
    await page.locator(`[data-card-id="${card.id}"]`).press('Enter')
    return card
  }
  await open('content.text')
  assert.equal(await text.inputValue(), script)
  await page.keyboard.press('Escape')
  const video = await open('content.video')
  const preview = media.locator('video')
  assert.ok((await preview.getAttribute('src')).includes(video.file_id))
  await preview.evaluate(async element => {
    element.muted = true
    await element.play()
  })
  await page.waitForFunction(() => document.querySelector('.wb-details video')?.currentTime > 0)
  assert.deepEqual(await readDocument(), saved)
} finally {
  await cleanup()
}
