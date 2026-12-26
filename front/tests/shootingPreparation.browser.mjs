import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

for (const failure of [true, false]) {
  const env = failure
    ? { CANVAS_BROWSER_ANALYSIS_TIMEOUT: '1', CANVAS_BROWSER_ANALYSIS: '{}' }
    : { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({
      identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }],
    }) }
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 's08-preparation-', port: 16801, apiPort: 17801, env,
  })
  try {
    const page = await device()
    const { send } = storyboardRequests(page, api + '/test/runtime-controls')
    const url = origin + '/projects/canvas-project?tab=chapters'
    const button = name => page.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    const { id } = await enterUnderstanding({ page, url, index: 2, title: '夜景', raw: '黑场。' })
    const path = studio + '/chapters/' + id
    const save = async () => {
      const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
      await click('保存')
      const response = await saved
      assert.ok(response.ok(), await response.text())
      await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    }
    await click('剧本')
    if (!failure) {
      await click('生成剧本')
      await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
      await save()
      await page.goto(url + '&edit=' + id + '&panel=script')
    }
    await click('手动编写')
    await click('继续手写')
    await click('插入空场')
    await page.getByRole('textbox', { name: '全章明确要求' }).fill('不可露出窗外。')
    await click('添加动作')
    await page.getByRole('textbox', { name: '动作', exact: true }).fill('灯灭。')
    await save()
    if (failure) {
      await click('编辑原文')
      const fresh = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await click('分析原文')
      const task = (await (await fresh).json()).data.task_id
      await page.waitForFunction(async path => (await (await fetch(path)).json()).data?.status === 'failed',
        origin + '/api/v1/film/tasks/' + task + '/result')
    }
    const before = await send(path)
    assert.equal(before.structured_script.identity_basis.status, failure ? 'missing' : 'confirmed')
    const calls = async () => (await send(api + '/test/runtime-controls')).analysis_calls?.length ?? 0
    // 超时回执和回环提供方的请求计数由不同协程更新。
    for (let retry = 0; retry < 50 && !await calls(); retry++) await delay(100)
    const count = await calls()
    assert.equal(count, 1)
    await page.goto(url + '&canvases=' + id)
    await click('新建拍摄方案')
    const dialog = page.getByRole('dialog', { name: '拍摄准备', exact: true })
    await dialog.getByText(failure ? /最近一次章节分析失败/ : /已确认空清单/).waitFor()
    assert.match(await dialog.innerText(), /拍摄要求 · 不可露出窗外。/)
    assert.match(await dialog.innerText(), failure ? /请先补齐依据/ : /可准备专业设计和文字分镜/)
    await click(failure ? '前往故事理解补齐身份' : '返回剧本')
    await button(failure ? '故事身份' : '插入空场').waitFor()
    assert.deepEqual(await send(path), before)
    assert.equal(await calls(), count)
    console.log(id, before.structured_script.identity_basis.status, count)
  } finally { await cleanup() }
}
