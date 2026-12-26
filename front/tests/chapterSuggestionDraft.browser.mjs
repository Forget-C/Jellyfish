import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const sourceRace = process.argv.includes('--source-race')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-suggestion-draft-', port: sourceRace ? 36053 : 35829, apiPort: sourceRace ? 39053 : 38829,
  env: { CANVAS_TEST_CONTEXT: '1', CHAPTER_IDENTITY_TEST: '1' },
})
async function journey() {
  const page = await device()
  page.setDefaultTimeout(10000)
  const analysis = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/analysis/tasks')) analysis.push(request.url())
  })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project_id = 'canvas-project'
  const url = origin + '/projects/' + project_id + '?tab=chapters'
  const chapters = studio + '/chapters'
  const inbox = chapters + '/project-suggestions?project_id=' + project_id
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const check = name => page.getByRole('checkbox', { name, exact: true })
  const raw = field('章节原文')
  const open = () => button('试算项目建议').click()
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('新稿')
  await raw.fill('老林遇见路人。')
  await button('故事理解').click()
  await button('故事身份').click()
  await raw.focus()
  await raw.evaluate(el => el.setSelectionRange(0, 2))
  await button('以选段建立身份').click()
  await field('故事身份名称').fill('林渡')
  await open()
  await check('建议更新 林渡').check()
  await field('疑点 林渡').fill('确认本名')
  await button('继续编辑').click()
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '其他项目', style: '真人都市' })
  await page.goto(origin + '/projects/' + other.id + '?tab=chapters')
  await button(/新建章节/).click()
  await raw.waitFor()
  assert.equal(await button(/续写 · 新稿/).count(), 0)
  const switchTo = user => send(api + '/test/runtime-controls', { subject: ['default', user] })
  await switchTo('other')
  await page.goto(url)
  await button(/新建章节/).click()
  await raw.waitFor()
  assert.equal(await button(/续写 · 新稿/).count(), 0)
  await switchTo('admin')
  await page.goto(url)
  await button(/新建章节/).click()
  await button(/续写 · 新稿/).click()
  await open()
  assert.ok(await check('建议更新 林渡').isChecked())
  assert.equal(await field('疑点 林渡').inputValue(), '确认本名')
  assert.deepEqual(await send(inbox), [])
  await button('取消本次项目更新').click()
  assert.ok(!(await check('建议更新 林渡').isChecked()))
  await button('继续编辑').click()
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  assert.equal((await created).status(), 201)
  assert.deepEqual(await send(inbox), [])

  const people = studio + '/projects/' + project_id + '/story-identities'
  const engineer = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林先生', kind: 'person', identification: '车间工程师' },
  })
  const initial = await send(people)
  const raw_text = '林工遇到路人。'
  const source_identities = ['林工', '路人'].map((excerpt, i) => ({
    name: excerpt, id: 'local-' + i, source: 'manual', mentioned_only: false,
    start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt,
  }))
  const id = crypto.randomUUID()
  await send(chapters, { id, project_id, index: 2, title: '晚班', raw_text, source_identities })
  const path = chapters + '/' + id
  const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
  const [local] = (await preview({ selections: [] })).evidence
  const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
  const { confirmation } = await preview(changes)
  await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
  const history = await send(path + '/history')
  const before = await send(inbox)
  await page.goto(url)
  await button(/晚班 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  if (process.argv.includes('--new-alias')) {
    await raw.fill(raw_text + '大家叫他林师傅。')
    await raw.focus()
    await raw.evaluate(el => el.setSelectionRange(11, 14))
    await button('选段加入称谓').first().click()
    await open()
    await button('查看明细').click()
    await check('建议更新 林师傅').check()
    await button('预览选中更新').click()
    await field('决定理由').fill('原句明示')
    await button('保存并更新项目').click()
    await page.getByText('章节已保存，项目已更新').waitFor()
    assert.equal((await send(path)).raw_text, raw_text + '大家叫他林师傅。')
    assert.equal((await send(inbox)).find(item => item.value === '林师傅').decision, '采用称谓')
    assert.equal((await send(path + '/history')).length, history.length + 1)
    return
  }
  await field('故事身份名称').last().fill('小张')
  await open()
  await button('逐项核对').click()
  await check('建议更新 林工').check()
  await field('疑点 林工').fill('是否仍在工厂')
  await button('下一项').click()
  await check('建议更新 小张').check()
  await button('上一项').click()
  assert.ok(await check('建议更新 林工').isChecked())
  assert.deepEqual(await send(inbox), before)
  assert.deepEqual(await send(path + '/history'), history)
  assert.equal((await send(path)).source_identities[1].name, '路人')
  await send(path + '/suggestion-decisions?project_id=' + project_id, {
    token: before[0].token, action: '暂缓', reason: '另行核对',
  })
  await page.reload()
  await open()
  await button('查看明细').click()
  await page.getByText('依据已变，请重新核对此项').waitFor()
  assert.equal(await field('疑点 林工').inputValue(), '是否仍在工厂')
  assert.ok(!(await check('建议更新 林工').isChecked()))
  assert.ok(await check('建议更新 小张').isChecked())
  await check('建议更新 林工').check()
  await button('继续编辑').click()
  await button('仅确认本章').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await send(path)).source_identities[1].name, '小张')
  assert.equal((await send(inbox))[0].decision, '暂缓')
  assert.deepEqual(await send(people), initial)
  await page.goto(origin + '/projects/' + project_id + '?tab=story')
  await button('章节建议').click()
  await page.getByText(/另行核对/).first().waitFor()
  assert.equal(await page.getByText(/是否仍在工厂/).count(), 0)

  const submit = path + '/suggestion-decisions?project_id=' + project_id
  const stale = await page.request.post(submit, { data: {
    token: (await send(inbox))[0].token, action: '采用称谓', reason: '旧章稿', expected_basis_version: '0'.repeat(64),
  } })
  assert.equal(stale.status(), 409)
  assert.deepEqual(await send(people), initial)

  await page.goto(url)
  await button(/晚班 · 编辑章节/).click()
  await field('章节名称').fill('')
  await button('故事理解').click()
  await open()
  await button('查看明细').click()
  await check('建议更新 林工').check()
  await button('预览选中更新').click()
  const previewDialog = page.getByRole('dialog', { name: '本次项目更新' })
  await previewDialog.getByText(/林工/).first().waitFor()
  assert.ok(!(await previewDialog.innerText()).includes('小张'))
  await previewDialog.getByRole('textbox').fill('本章称呼有原文依据')
  await button('保存并更新项目').click()
  await page.getByText('未确认章节保存，未提交项目更新').waitFor()
  assert.equal((await send(path)).title, '晚班')
  assert.deepEqual(await send(people), initial)
  assert.equal(await field('章节名称').inputValue(), '')
  await field('章节名称').fill('交接晚班')
  await button('故事理解').click()
  await open()
  await button('查看明细').click()
  assert.ok(await check('建议更新 林工').isChecked())
  await button('预览选中更新').click()
  await previewDialog.getByRole('textbox').fill('本章称呼有原文依据')
  if (process.argv.includes('--offline')) {
    page.on('response', response => {
      if (response.url() === origin + new URL(path).pathname && response.request().method() === 'PATCH') {
        void page.context().setOffline(true)
      }
    })
    await button('保存并更新项目').click()
    await page.getByText(/请先核实原请求/).first().waitFor()
    await page.context().setOffline(false)
    const pending = await page.getByText(/请先核实原请求/).first().innerText()
    await page.reload()
    await button('故事理解').click()
    await page.getByText(pending, { exact: true }).waitFor()
    await button('核实原请求').click()
    await page.getByText(/未查到项目更新回执/).waitFor()
    assert.deepEqual(await send(people), initial)
    return
  }
  if (sourceRace || process.argv.includes('--conflict')) {
    const defer = { token: (await send(inbox))[0].token, action: '暂缓', reason: '另一入口重新暂缓' }
    if (sourceRace) {
      const { overlap } = await import('./chapterSourceRace.mjs')
      const peer = storyboardRequests(await device(), api + '/test/runtime-controls').send
      await page.route(origin + new URL(path).pathname, async route => {
        if (route.request().method() !== 'PATCH') return route.continue()
        const response = await overlap(path, route.request().postDataJSON(), 'PATCH', () => peer(submit, defer), 200)
        await route.fulfill(response)
      })
    } else {
      await send(submit, defer)
    }
    await button('保存并更新项目').click()
    await page.getByText('章节已保存，部分项目更新需重新核对').waitFor()
    await page.getByText(/林工 · 未生效.*重新核对/).waitFor()
    const savedHistory = await send(path + '/history')
    assert.equal((await send(path)).title, '交接晚班')
    assert.deepEqual(await send(people), initial)
    assert.equal((await send(inbox))[0].decision_reason, '另一入口重新暂缓')
    await page.reload()
    await open()
    await button('查看明细').click()
    await page.getByText('依据已变，请重新核对此项').waitFor()
    await check('建议更新 林工').check()
    await button('预览选中更新').click()
    await previewDialog.getByRole('textbox').fill('核实本章原句')
    await button('仅更新项目').click()
    await page.getByText('章节已保存，项目已更新').waitFor()
    const read = storyboardRequests(await device(), api + '/test/runtime-controls').send
    assert.deepEqual(await read(path + '/history'), savedHistory)
  } else {
    await button('保存并更新项目').click()
    await page.getByText('章节已保存，项目已更新').waitFor()
  }
  assert.equal((await send(path)).title, '交接晚班')
  assert.equal((await send(inbox))[0].decision, '采用称谓')
  const evidence = await send(studio + '/projects/' + project_id + '/story-evidence/identity/' + engineer.id)
  const alias = evidence.items.find(row => row.value === '林工')
  assert.equal(alias.origin, 'chapter')
  assert.equal(evidence.citations[alias.decision_id].sentence, raw_text)
  await page.goto(origin + '/projects/' + project_id + '?tab=story')
  await button(/林先生.*车间工程师/).click()
  await page.getByText('身份事实依据', { exact: true }).click()
  await page.getByLabel('核对事实').selectOption(alias.id)
  await page.locator('.story-evidence summary.story-source').first().click()
  await page.getByText(/第 2 章.*林工遇到路人。/).waitFor()
  assert.deepEqual(analysis, [])
}
try { await journey() } finally {
  await cleanup()
}
