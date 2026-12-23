import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4916, 8916]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-merge-', port: 4916, apiPort: 8916,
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
  const path = '/projects/' + id + '/story-relations'
  const person = (display_name, identification, summary) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, summary, kind: 'person' },
  })
  const jiang = await person('江涛', '剧作家')
  const lin = await person('林渡', '工程师', '哥哥的本名为江涛')
  const people = path.replace('story-relations', 'story-identities')
  const old = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '江先生', kind: 'person', aliases: ['江老师'] },
    role: { name: '少年江涛', stage: '少年', evidence: '旧居相片', confirmation: 'confirmed' },
  })
  const edge = await send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: old.id, target_id: lin.id,
    semantic: 'mentor', scope: '成年', evidence: '林渡拜师', confirmed_setting: true,
  })
  const open = async view => {
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByRole('button', { name: /江涛.*剧作家/ }).click()
  }
  await open(page)
  const button = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const preview = async () => {
    await button('合并身份')
    await page.getByRole('dialog').getByLabel('被合入身份').selectOption(old.id)
    await button('预览合并')
    const dialog = page.getByRole('dialog')
    await dialog.getByText(/少年江涛/).first().waitFor({ timeout: 5000 })
    await dialog.getByText(/林渡拜师/).first().waitFor()
    await dialog.getByLabel('显示名称').selectOption('keep')
  }
  await preview()
  await button('取消合并')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal((await send(people)).items.length, 3)
  await preview()
  await page.context().setOffline(true)
  await button('确认合并')
  await page.getByText(/结果不明/).waitFor()
  await page.context().setOffline(false)
  await button('原请求重试')
  await page.getByText(/已合并至/).first().waitFor()
  assert.equal((await send(people)).items.length, 2)
  assert.equal((await send(people + '/' + old.id)).merged_into, jiang.id)
  const merged = await send(people + '/' + jiang.id)
  assert.equal(merged.roles[0].identity_id, jiang.id)
  assert.equal((await send(path + '/' + lin.id)).items[0].source_id, jiang.id)
  const evidence = await send(path.replace('story-relations', 'story-evidence/relation/') + edge.id)
  assert.equal(evidence.items[0].groups[0].sources[0].request_id, edge.request_id)
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await open(reopened)
  await reopened.getByText("追查合并去向", { exact: true }).click()
  await reopened.getByLabel("原身份编号").fill(old.id, { timeout: 5000 })
  await reopened.getByRole("button", { name: "追查编号" }).click()
  await reopened.getByText(/江先生 → 江涛/).first().waitFor({ timeout: 5000 })
  assert.ok(await reopened.locator('input').evaluateAll(inputs => inputs.some(input => input.value === '江老师')))
  await reopened.getByRole('button', { name: '合并身份' }).press('Enter')
  await reopened.getByLabel('被合入身份').selectOption(lin.id)
  await reopened.getByRole('button', { name: '预览合并' }).click()
  await reopened.getByText(/自环/).first().waitFor()
  assert.equal(await reopened.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.equal(await reopened.getByRole('button', { name: '确认合并' }).isDisabled(), true)
  await reopened.keyboard.press('Escape')
  await reopened.getByRole('dialog').waitFor({ state: 'hidden' })
  console.log('Story merge browser checks passed')
} finally {
  await cleanup()
}
