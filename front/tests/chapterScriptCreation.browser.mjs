import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '第12A场 车间 夜\n动作：林渡转身。\n林渡（低声）：还要 3.5 元。'
const identities = [{ name: '林渡', unit: 2, excerpt: '林渡转身', attributes: { kind: 'person' }, reason: '动作主体' }]
const references = [1, 2].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡转身'],
}))
const variants = { 写废稿: '林渡离开。', 写车间: raw.replace('3.5', '10') }
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's07-creation-', port: 16745, apiPort: 17745,
  env: { CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { variants } }), CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_REWRITE: JSON.stringify({ '': { changes: [{ index: 0, text: '林渡转过身来。' }] } }),
    CANVAS_BROWSER_SEMANTIC: JSON.stringify({ targeted: [{ index: 0, finding: '等价转述' }] }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
console.log(output)
try {
  const page = await device()
  const { send, headers } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const list = async () => (await send(studio + '/chapters?project_id=canvas-project')).items
  const tasks = []
  page.on('request', request => {
    if (request.url().endsWith('/analysis/tasks') && request.method() === 'POST') tasks.push(request.postDataJSON())
  })
  for (const [index, title] of ['已有正文', '创意选稿'].entries()) {
    if (!index) await enterUnderstanding({ page, url, index: 1, title, raw })
    else {
      await page.goto(url)
      await button(/新建章节/).click()
      await page.getByRole('radio', { name: '从创意开始' }).check()
      await field('章节名称').fill(title)
      await field('最初创意').fill('灯下的车间')
      for (const [i, choice] of Object.keys(variants).entries()) {
        await field('本次生成建议').fill(choice)
        await button(i ? '再次生成' : '生成候选稿').click()
        assert.equal(await field('候选稿').nth(i).inputValue(), variants[choice])
      }
      await button('核对候选稿').last().click()
      await button('预览整篇替换').click()
      await button('整篇应用').click()
      assert.equal(await field('章节原文').inputValue(), variants.写车间)
      await field('章节原文').fill(raw)
      await button('故事理解').click()
    }
    await button('剧本').click({ timeout: 2500 })
    await button('生成剧本').click()
    for (const label of ['授权补查全文身份', '授权补查指代', '按原稿生成候选']) {
      await button(label).waitFor({ timeout: 7000 })
      await analyzeChapter(page, { id: 'drafts', api, send }, label)
    }
    await button('应用到本机稿').click({ timeout: 5000 })
    await field('动作').fill('林渡回身。')
    await button('编辑原文').click()
    await field('章节原文').fill(raw + '旧')
    await button('剧本').click()
    await page.getByText(/原文或理解已变化，剧本保留原有内容/).waitFor({ timeout: 2500 })
    await page.getByText('本机剧本依据与当前新建稿不同').click({ timeout: 2500 })
    await button('编辑原文').click()
    await field('章节原文').fill(raw)
    await button('剧本').click()
    await page.reload()
    await button(/新建章节/).click()
    await button('续写 · ' + title).click()
    assert.equal(await field('动作').inputValue(), '林渡回身。')
    assert.equal(tasks.length, 3 * (index + 1))
    assert.ok(tasks.every(task => task.raw_text === raw))
    assert.equal((await list()).length, index)
    const rejected = []
    await page.route('**/studio/chapters', async route => {
      const request = route.request()
      if (request.method() === 'POST') {
        for (const invalidate of [
          body => { body.draft_analysis.task_id = body.structured_script.conversion.task_id },
          body => { body.structured_script.conversion.links[0].excerpt = '篡改' },
          body => { body.raw_text += '已变化' },
          body => { body.structured_script.scenes[0].items = [] },
        ]) {
          const body = request.postDataJSON()
          invalidate(body)
          const invalid = await page.request.post(studio + '/chapters', { data: body, headers: headers() })
          rejected.push(invalid.status())
        }
      }
      await route.continue()
    }, { times: 1 })
    const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
    await button('完成创建').click()
    await button('确认创建').click()
    const response = await created
    assert.ok(response.ok(), await response.text())
    assert.deepEqual(rejected, [409, 409, 409, 422])
    const chapter = await send(studio + '/chapters/' + (await response.json()).data.id)
    assert.equal(chapter.raw_text, raw)
    assert.equal(chapter.structured_script.scenes[0].heading, '车间 夜')
    assert.equal(chapter.structured_script.scenes[0].items[0].text, '林渡回身。')
    assert.equal(chapter.structured_script.scenes[0].items[1].text, '还要 3.5 元。')
    assert.equal(chapter.structured_script.conversion.references.length, 2)
    assert.equal(chapter.understanding.identity_reading.identities[0].name, '林渡')
    assert.equal((await send(studio + '/chapters/' + chapter.id + '/history')).length, 1)
    assert.equal((await list()).length, index + 1)
    console.log(title, chapter.id, chapter.structured_script.conversion.task_id)
    await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
    if (process.argv.includes('--delivery')) {
      const { checkPreparation } = await import('./script-handoff.mjs')
      const path = studio + '/chapters/' + chapter.id
      const reopen = async () => {
        const fresh = await device()
        await fresh.goto(url)
        await fresh.getByRole('button', { name: new RegExp(title + ' · 编辑章节') }).click()
        await fresh.getByRole('button', { name: '剧本', exact: true }).click()
        return fresh
      }
      const fresh = await reopen()
      const click = name => fresh.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
      const analyze = name => analyzeChapter(fresh, { api, id: chapter.id, send }, name)
      await click(/核对清单/)
      await click(/^语义待查/)
      await analyze('授权定向核对')
      await fresh.getByText(/等价转述.*林渡回身/).first().waitFor({ timeout: 4000 })
      await click(/核对清单/)
      await click('局部重做')
      await fresh.getByRole('region', { name: '按现稿调整' }).getByLabel(/林渡回身/).check()
      await analyze('按现稿生成候选')
      for (const choice of ['采用此项', '预览所选修改', '应用所选到本机稿']) await click(choice)
      assert.deepEqual(await send(path), chapter)
      await click('保存')
      await fresh.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 6000 })
      await fresh.close()
      const reader = await reopen()
      const current = await send(path)
      const [action, dialogue] = current.structured_script.scenes[0].items
      const [initial, speech] = chapter.structured_script.scenes[0].items
      assert.equal(action.text, '林渡转过身来。')
      assert.equal(action.id, initial.id)
      assert.deepEqual(action.participant_ids, initial.participant_ids)
      assert.deepEqual(dialogue, speech)
      assert.deepEqual(current.structured_script.conversion, chapter.structured_script.conversion)
      assert.deepEqual(current.understanding, chapter.understanding)
      assert.equal(current.raw_text, raw)
      await checkPreparation(reader, send, path)
      console.log('采用重做', title, chapter.id, action.revision.task_id)
      await reader.close()
    }
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await field('章节名称').fill('仅有标题')
  await button('剧本').click()
  for (const label of ['手动编写', '继续手写', '插入空场']) await button(label).click()
  await field('场头').fill('雨夜')
  await button('完成创建').click()
  await button('只创建章节，保留本机剧本').click()
  await page.waitForURL(url => url.searchParams.has('edit'))
  const id = new URL(page.url()).searchParams.get('edit')
  assert.equal((await send(studio + '/chapters/' + id)).structured_script, null)
  await page.reload()
  assert.equal(await field('场头').inputValue(), '雨夜')
  assert.equal((await list()).length, 3)
  await page.goto(url)
  await button(/新建章节/).click()
  await field('章节名称').fill('手写起稿')
  await field('章节原文').fill('背景设定。')
  await button('剧本').click()
  for (const label of ['手动编写', '继续手写', '插入空场', '添加动作']) await button(label).click()
  await field('动作').fill('风停了。')
  await button('完成创建').click()
  const manual = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('确认创建').click()
  const record = (await (await manual).json()).data
  assert.equal(record.structured_script.origin, 'manual')
  assert.equal(record.structured_script.scenes[0].items[0].text, '风停了。')
  assert.equal((await list()).length, 4)
  assert.equal(tasks.length, 6)
} finally { await cleanup() }
