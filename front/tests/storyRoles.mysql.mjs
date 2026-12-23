import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4906, 8906]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-roles-', port: 4906, apiPort: 8906,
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
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  await page.getByText('尚无故事身份').waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByLabel(name, { exact: true })
  const save = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST', { timeout: 20000 }),
      button('保存设定').click({ timeout: 5000 }),
    ])
    const receipt = (await response.json()).data
    assert.deepEqual(await send(path + '/' + receipt.id), receipt)
    await page.getByText(receipt.id, { exact: true }).waitFor()
    return receipt
  }
  await button('新建身份').click()
  await field('显示名称').fill('林渡')
  await field('经历').fill('返乡')
  const first = await save()
  assert.deepEqual(first.roles, [])
  await button('明确默认阶段').click({ timeout: 5000 })
  await field('角色名称').fill('青年林渡')
  await field('阶段或形态').fill('青年')
  await field('角色辨识说明').fill('在渡口工作')
  await field('适用剧情范围').fill('离乡之前')
  await field('角色特征').fill('左撇子\n戴眼镜')
  await field('角色依据').fill('渡口设定')
  await field('阶段确认').selectOption('confirmed')
  const youth = await save()
  assert.deepEqual(youth.facts, first.facts)
  await button('新增故事角色').click()
  await field('角色名称').fill('老年林渡')
  await field('阶段或形态').fill('老年')
  await field('角色依据').fill('返乡设定待查')
  const elder = await save()
  assert.equal(elder.roles[1].confirmation, 'pending')
  await button('编辑故事角色').first().click()
  await field('角色名称').fill('小林')
  const edited = await save()
  assert.equal(edited.roles[0].id, youth.roles[0].id)
  await field('简要设定').fill('医生，临时穿蓝衣')
  const identity = await save()
  assert.deepEqual(identity.roles, edited.roles)
  assert.deepEqual((await send(path)).items, [identity])
  assert.ok(identity.roles.every(role => role.identity_id === first.id))
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(page.url())
  await reopened.getByRole('button', { name: /林渡/ }).click()
  for (const text of ['身份已确认', '小林 · 阶段已确认', '老年林渡 · 阶段待核对', '离乡之前', '渡口设定']) {
    await reopened.getByText(text, { exact: true }).waitFor({ timeout: 5000 })
  }
  await reopened.getByRole('button', { name: '编辑故事角色' }).first().click()
  assert.equal(await reopened.getByLabel('角色特征').inputValue(), '左撇子\n戴眼镜')
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story role browser checks passed')
} finally {
  await cleanup()
}
