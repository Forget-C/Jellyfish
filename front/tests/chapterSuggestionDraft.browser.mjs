import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-suggestion-draft-', port: 35821, apiPort: 38821,
  env: { CANVAS_TEST_CONTEXT: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device()
  page.setDefaultTimeout(10000)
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
} finally {
  await cleanup()
}
