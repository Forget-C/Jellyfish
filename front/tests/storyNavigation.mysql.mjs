import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4834, 8834]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-navigation-', port: 4834, apiPort: 8834, env: { STORY_ACCESS_TEST: '1' },
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-identities'
  for (let index = 0; index < 7; index++) await send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', identification: '旅客' + index, kind: 'person' },
  })
  await page.setViewportSize({ width: 1180, height: 540 })
  page.setDefaultTimeout(20000)
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  const list = page.getByRole('region', { name: '身份列表' })
  const rows = list.locator('button[aria-pressed]')
  const field = name => page.getByLabel(name, { exact: true })
  const button = name => page.getByRole('button', { name, exact: true })
  await field('姓名或称谓').fill('林渡')
  await field('筛选类型').selectOption('person')
  await field('姓名或称谓').press('Enter')
  await button('下一页').click()
  await button('上一页').waitFor()
  const choice = await rows.last().innerText()
  await rows.last().focus()
  const scroll = () => page.locator('.project-workbench-content').evaluate(node => node.scrollTop)
  const top = await scroll()
  assert.ok(top > 0)
  await rows.last().press('Enter')
  await page.waitForURL(/identity=/)
  const link = page.url()
  const identity = new URL(link).searchParams.get('identity')
  const original = await send(path + '/' + identity)
  assert.ok(choice.includes(original.attributes.identification))
  await page.goBack()
  await button('上一页').waitFor()
  assert.equal(await field('姓名或称谓').inputValue(), '林渡')
  assert.equal(await field('筛选类型').inputValue(), 'person')
  await list.locator('button[aria-pressed]:focus').waitFor()
  assert.equal(await list.locator(':focus').innerText(), choice)
  assert.equal(await scroll(), top)
  await page.goForward()
  await page.getByText(identity, { exact: true }).first().waitFor()
  await field('辨识说明').fill('本地输入')
  await page.goBack()
  await button('取消，继续编辑').click()
  assert.equal(await field('辨识说明').inputValue(), '本地输入')
  const other = await device({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await other.goto(link)
  const edit = other.getByLabel('辨识说明', { exact: true })
  await edit.fill('外部更新')
  await other.getByRole('button', { name: '保存设定' }).tap()
  await other.getByRole('button', { name: '返回列表' }).tap()
  assert.equal((await send(path + '/' + identity)).attributes.identification, '外部更新')
  await button('保存设定').click()
  await page.locator('.ant-alert-error').first().waitFor()
  assert.equal(await field('辨识说明').inputValue(), '本地输入')
  assert.equal((await send(path + '/' + identity)).attributes.identification, '外部更新')
  await rows.first().click()
  await button('放弃修改并继续').click()
  await page.waitForURL(url => url.href !== link)
  const elsewhere = await project()
  await send(path.replace(id, elsewhere), { request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', kind: 'person', identification: '其他项目' } })
  await other.goto(link.replace(id, elsewhere))
  await other.getByText('未找到该身份，请返回列表重新选择').waitFor()
  assert.equal(await other.getByLabel('显示名称', { exact: true }).count(), 0)
  const access = async denied => {
    const response = await page.request.post(api + '/test/runtime-controls', {
      data: { denied_story_project: denied ? id : null },
    })
    assert.ok(response.ok())
  }
  await other.goto(link)
  await edit.fill('撤权后的输入')
  const evidence = path.replace('story-identities', 'story-evidence/identity/') + identity
  const beforeDenial = await send(evidence)
  await access(true)
  const blocked = await page.request.get(studio + evidence)
  assert.equal(blocked.status(), 403)
  assert.doesNotMatch(await blocked.text(), /林渡|旅客|外部更新/)
  const rejected = other.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'POST')
  await other.getByRole('button', { name: '保存设定' }).tap()
  assert.equal((await rejected).status(), 403)
  const checkDenied = async tab => {
    await tab.getByText('无权读取故事资料', { exact: true }).first().waitFor()
    assert.doesNotMatch(await tab.locator('body').innerText(), /林渡|旅客|外部更新|撤权后的输入/)
    assert.equal(await tab.getByRole('region', { name: '身份列表' }).count(), 0)
    assert.equal(await tab.getByRole('button', { name: /待核对/ }).count(), 0)
    assert.equal(await tab.locator('.story-evidence').count(), 0)
    assert.equal(await tab.getByLabel('显示名称', { exact: true }).count(), 0)
  }
  await checkDenied(other)
  await page.goto(link)
  await checkDenied(page)
  assert.equal((await send(path.replace(id, elsewhere))).items.length, 1)
  await access(false)
  assert.deepEqual(await send(evidence), beforeDenial)
  await button('重试').press('Enter')
  assert.equal(await field('辨识说明').inputValue(), '外部更新')
  assert.equal((await send(path + '/' + identity)).revision, original.revision + 1)
  const people = (await send(path)).items
  const [kept, old, removed, split] = people
  const pair = { keep: kept.id, absorb: old.id }
  const plan = await send(path + '/merge/preview', pair)
  await send(path + '/merge', { ...pair, basis: plan.basis, request_id: crypto.randomUUID(),
    choices: Object.fromEntries(plan.conflicts.map(field => [field, 'keep'])) })
  await other.goto(link.replace(identity, old.id))
  await other.getByText(old.id + ' · 已合并到主体 · ' + kept.id).waitFor()
  await other.getByRole('button', { name: '查看当前主体' }).tap()
  await other.getByText(kept.id, { exact: true }).first().waitFor()
  const remove = { identity_id: removed.id }
  const preview = await send(path + '/remove/preview', remove)
  await send(path + '/remove', { ...remove, basis: preview.basis, request_id: crypto.randomUUID() })
  await other.goto(link.replace(identity, removed.id))
  await other.getByText('该身份已移除，请返回列表重新选择').waitFor()
  assert.equal(await edit.count(), 0)
  const splitPath = path.replace('identities', 'splits')
  const target = { identity_id: split.id }
  const before = await send(splitPath + '/preview', target)
  await send(splitPath, { ...target, basis: before.basis, request_id: crypto.randomUUID(), names: ['甲', '乙'],
    retain: 0, assignments: { [split.facts.find(fact => fact.field === 'identification').id]: null } })
  await other.goto(link.replace(identity, split.id))
  await other.getByText('拆分后仍有资料归属待核对，请展开拆分记录').waitFor()
  await other.getByText('拆分记录', { exact: true }).tap()
  await other.getByText(/旅客.*待核对/).first().waitFor()
  await other.context().setOffline(true)
  await other.getByRole('button', { name: '返回列表' }).tap()
  await other.getByText('读取故事资料失败', { exact: true }).waitFor()
  await other.context().setOffline(false)
  await other.getByRole('button', { name: '重试' }).tap()
  await other.getByRole('region', { name: '身份列表' }).getByRole('button', { name: /林渡/ }).first().waitFor()
  console.log('Story navigation browser checks passed')
} finally {
  await cleanup()
}
