import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4911, 8911]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-evidence-', port: 4911, apiPort: 8911,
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
  const evidence = '/projects/' + id + '/story-evidence'
  const facts = await send(evidence + '/identity/' + jiang.id)
  const name = facts.items.find(item => item.field === 'display_name')
  assert.equal(name.groups[0].sources[0].request_id, jiang.request_id)
  const aunt = await person('江岚', '画家', '林渡的哥哥就是《听潮》的作者')
  const other = await person('徐帆', '编辑', '《听潮》作者实名江涛')
  const relation = await send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: jiang.id, target_id: lin.id,
    semantic: 'older_sibling', scope: '少年时期', kinship_type: '收养', term: '哥哥',
    evidence: '林渡由江家收养，江涛为长兄', confirmed_setting: true,
  })
  const open = async view => {
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByRole('button', { name: /江涛.*剧作家/ }).click()
    await view.getByText('身份事实依据', { exact: true }).click({ timeout: 5000 })
  }
  await open(page)
  await page.getByLabel('核对事实').selectOption(name.id)
  const add = async (sources, stance) => {
    await page.getByLabel('作用方向').selectOption(stance)
    for (const [index, source] of sources.entries()) {
      if (index) await page.getByRole('button', { name: '添加合读材料' }).click()
      await page.getByLabel('决定编号 ' + (index + 1)).fill(source.request_id)
    }
    const [saved] = await Promise.all([
      page.waitForResponse(r => r.url().includes(evidence) && r.request().method() === 'POST'),
      page.getByRole('button', { name: '保存依据组' }).click(),
    ])
    const receipt = (await saved.json()).data
    assert.equal(receipt.fact_id, name.id)
    assert.deepEqual(receipt.sources.map(s => s.request_id), sources.map(s => s.request_id))
    await page.getByText(receipt.request_id, { exact: false }).first().waitFor()
  }
  await add([lin], 'support')
  await add([aunt, other], 'support')
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await open(reopened)
  await reopened.getByLabel('核对事实').selectOption(name.id)
  assert.equal(await reopened.getByText('支持 · 独立成立', { exact: true }).count(), 2)
  await reopened.getByText('支持 · 须合读', { exact: true }).waitFor()
  await reopened.getByText(aunt.request_id, { exact: true }).click()
  await reopened.getByText('显示名称 · 江岚', { exact: true }).waitFor()
  await reopened.getByRole('button', { name: /林渡.*年幼手足/ }).click()
  await reopened.context().setOffline(true)
  await reopened.getByText('关系事实依据', { exact: true }).click()
  await reopened.getByText(/暂时无法查证/).first().waitFor()
  await reopened.context().setOffline(false)
  await reopened.getByRole('button', { name: '重试读取' }).click()
  const relationFacts = (await send(evidence + '/relation/' + relation.id)).items
  const detail = relationFacts.find(item => item.field === 'kinship_type')
  await reopened.getByLabel('核对事实').nth(1).selectOption(detail.id)
  await reopened.getByText('收养 · 少年时期', { exact: true }).waitFor()
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story evidence browser checks passed')
} finally {
  await cleanup()
}
