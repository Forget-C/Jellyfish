import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4818, 8818]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-removal-', port: 4818, apiPort: 8818,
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
  const group = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '东江报社', kind: 'group' },
  })
  await send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: lin.id, target_id: group.id,
    semantic: 'employed', position: '记者', start_year: 1998, scope: '入职', evidence: '聘书', confirmed_setting: true,
  })
  const open = async view => {
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
  }
  await open(page)
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' }).click({ timeout: 6000 })
  const dialog = page.getByRole('dialog')
  await button(/江先生.*人物/)
  await button('移除身份')
  await dialog.getByText(/少年江涛/).first().waitFor()
  assert.ok(await dialog.getByRole('button', { name: '确认移除' }).isDisabled())
  await button('取消移除')
  await button(/江涛.*剧作家/)
  await button('移除身份')
  await dialog.getByText(/不能撤销/).waitFor()
  await send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: jiang.id, target_id: lin.id,
    semantic: 'mentor', scope: '误录', evidence: '旧稿', confirmed_setting: true,
  })
  await button('确认移除')
  await dialog.getByText(/引用已变化/).waitFor()
  await button('取消移除')
  await button('移除身份')
  await dialog.getByText(/旧稿/).waitFor()
  assert.ok(await dialog.getByRole('button', { name: '确认移除' }).isDisabled())
  await button('取消移除')
  await button('重新查阅')
  await button('批量修订或解除')
  await dialog.getByRole('checkbox', { name: /误录/ }).check()
  await dialog.getByLabel('处理方式').selectOption('unlink')
  await button('预览变更')
  await dialog.getByText(/从未成立/).first().waitFor()
  await button('确认提交')
  await page.getByText(/已提交 1 项/).waitFor()
  await button('移除身份')
  await button('确认移除')
  await page.getByText(/已移除身份/).waitFor()
  assert.ok((await send(people + '/' + jiang.id)).removed)
  assert.equal((await send(people)).items.length, 3)
  await button(/林渡.*工程师/)
  await button(/东江报社.*入职/)
  await page.getByLabel('剧情结束年').fill('2003')
  await page.getByLabel('确认独立组织设定').check()
  await button('保存关系')
  await page.getByRole('button', { name: /1998 – 2003/ }).waitFor()
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await open(reopened)
  await reopened.getByRole('button', { name: /林渡.*工程师/ }).click()
  assert.equal(await reopened.getByRole('button', { name: /江涛.*剧作家/ }).count(), 0)
  await reopened.getByRole('button', { name: /1998 – 2003/ }).waitFor()
  await reopened.getByRole('button', { name: '移除身份' }).press('Enter')
  const modal = reopened.getByRole('dialog')
  await modal.getByText(/历史关系仍引用/).waitFor()
  assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth))
  await reopened.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  assert.equal((await send(path + '/' + lin.id)).items.length, 1)
  assert.equal((await send(people + '/' + old.id)).roles[0].name, '少年江涛')
  console.log('Story removal browser checks passed')
} finally {
  await cleanup()
}
