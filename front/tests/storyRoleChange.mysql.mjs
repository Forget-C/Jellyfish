import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4914, 8914]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-role-change-', port: 4914, apiPort: 8914,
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
  const person = (identification, role) => send(path, {
    attributes: { display_name: '林渡', kind: 'person', identification },
    request_id: crypto.randomUUID(), expected_revision: 0, role,
  })
  const a = await person('医生', { name: '小林', stage: '青年', traits: ['长发', '眼镜'], evidence: '手稿', confirmation: 'confirmed' })
  const b = await person('工程师')
  const button = name => page.getByRole('button', { name, exact: true }).first()
  const field = name => page.getByLabel(name, { exact: true })
  const submit = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/role-change')), button('确认调整').click(),
    ])
    assert.ok(response.ok(), await response.text())
    const result = (await response.json()).data
    await page.getByText(result.request_id, { exact: false }).first().waitFor()
    assert.deepEqual(await send(path + '/' + a.id), result.owner)
    return result
  }
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  await page.getByRole('button', { name: /医生/ }).first().click()
  await button('调整角色').click({ timeout: 5000 })
  await button('预览调整').click()
  await field('长发').selectOption('source')
  await button('取消调整').click()
  assert.deepEqual(await send(path + '/' + a.id), a)
  await button('调整角色').click()
  await button('预览调整').click()
  await field('新角色名称').fill('老林')
  await field('新阶段').fill('晚年')
  await field('新阶段依据').fill('后记')
  await field('长发').selectOption('source')
  await field('眼镜').selectOption('target')
  const edge = await send(path.replace('story-identities', 'story-relations'), {
    source_id: a.id, target_id: b.id, semantic: 'mentor', scope: '青年', evidence: '拜师',
    confirmed_setting: true, request_id: crypto.randomUUID(), expected_revision: 0,
  })
  await button('确认调整').click()
  await page.getByText(/新增或变化/).waitFor()
  assert.equal(await field('眼镜').inputValue(), 'target')
  await field(edge.id).selectOption('pending')
  const split = await submit()
  assert.deepEqual(split.owner.roles.map(r => r.traits), [['长发'], ['眼镜']])
  assert.ok(split.owner.roles[0].notes[0].pending)
  await button('调整角色').click()
  await field('调整方式').selectOption('merge')
  await field('保留角色').selectOption(split.owner.roles[1].id)
  await button('预览调整').click()
  await field('小林 · 青年').selectOption('target')
  await field('长发').selectOption('target')
  await field(edge.id).selectOption('identity')
  for (const select of await page.locator('.story-preview select').all()) {
    if (!await select.inputValue()) await select.selectOption('pending')
  }
  const merged = await submit()
  assert.equal(merged.owner.roles.length, 1)
  assert.deepEqual(merged.owner.roles[0].traits, ['眼镜', '长发'])
  await button('调整角色').click()
  await field('调整方式').selectOption('move')
  await field('目标身份').selectOption(b.id)
  await button('预览调整').click()
  await field(edge.id).selectOption('identity')
  for (const select of await page.locator('.story-preview select').all()) {
    if (!await select.inputValue()) await select.selectOption('target')
  }
  const moved = await submit()
  assert.deepEqual(moved.owner.roles, [])
  assert.deepEqual(moved.destination.roles[0].traits, ['眼镜', '长发'])
  assert.ok(moved.destination.roles[0].notes.some(n => n.value === '眼镜' && n.evidence === '手稿'))
  assert.deepEqual(await send(path + '/' + b.id), moved.destination)
  assert.equal(moved.destination.roles[0].id, split.owner.roles[1].id)
  assert.equal((await send(path)).items.length, 2)
  assert.deepEqual((await send(path.replace('story-identities', 'story-relations') + '/' + a.id)).items, [edge])
  const mobile = await device({ viewport: { width: 390, height: 844 } })
  await mobile.goto(origin + '/projects/' + id + '?tab=story')
  await mobile.getByRole('button', { name: /工程师/ }).first().click()
  await mobile.getByText('老林 · 阶段待核对').waitFor()
  await mobile.getByText(/晚年 · 眼镜 · 长发/).waitFor()
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  console.log('Role corrections passed')
} finally {
  await cleanup()
}
