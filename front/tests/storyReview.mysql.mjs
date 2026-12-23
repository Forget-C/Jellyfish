import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4912, 8912]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-review-', port: 4912, apiPort: 8912,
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
  const twin = await person("江涛", "画家")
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
  const panel = page.locator('.story-evidence').first()
  const submit = async (box, action, reason, blocked) => {
    await box.getByLabel('处理方式').selectOption(action)
    if (action === 'distinct') await box.getByLabel('排除为同一身份').selectOption(twin.id)
    await box.getByLabel('说法或决定依据').fill(reason)
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/review')),
      box.getByRole('button', { name: '保存核对决定' }).click(),
    ])
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    assert.equal(receipt.blocked, blocked)
    await box.getByText(receipt.request_id, { exact: false }).first().waitFor()
    await box.getByText(reason, { exact: true }).first().waitFor()
  }
  await panel.getByText('核对反证与人工决定').click()
  await submit(panel, 'distinct', '画家与剧作家同名，出生地不同', false)
  await panel.getByLabel('核对事实').selectOption(name.id)
  await panel.getByText('核对反证与人工决定').click()
  await submit(panel, 'dialogue', '阿旧说眼镜是江涛的', false)
  await submit(panel, 'retelling', '阿旧又说眼镜属于林渡', false)
  await submit(panel, 'doubt', '眼镜上的江涛究竟是哪一位', false)
  await page.getByRole('button', { name: /林渡.*年幼手足/ }).click()
  const box = page.locator('.story-evidence').nth(1)
  await box.getByText('关系事实依据').click()
  await box.getByText('核对反证与人工决定').click()
  await submit(box, 'conflict', '少年时期江家并未办理收养', true)
  await submit(box, 'keep', '先保存原说法', true)
  assert.deepEqual((await send(path + '/' + lin.id)).items, [])
  assert.equal((await send(path + '/paused', { identity: jiang.id })).items[0].id, relation.id)
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await open(reopened)
  await reopened.getByText(/已明确区分身份.*出生地不同/).waitFor()
  await reopened.getByLabel('核对事实').first().selectOption(name.id)
  await reopened.getByText('阿旧说眼镜是江涛的').waitFor()
  await reopened.getByText('阿旧又说眼镜属于林渡').waitFor()
  await reopened.getByRole('button', { name: '查阅暂停关系' }).click()
  await reopened.getByRole('button', { name: /林渡.*年幼手足/ }).click()
  await reopened.getByText('关系事实依据').click()
  await reopened.getByText(/已暂停正式使用/).waitFor()
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story review browser checks passed')
} finally {
  await cleanup()
}
