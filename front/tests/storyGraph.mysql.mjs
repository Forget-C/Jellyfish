import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4930, 8930]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-graph-', port: 4930, apiPort: 8930,
})
try {
  const page = await device()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const library = /@antv_g6\.js/
  const loaded = []
  page.on('request', request => { if (library.test(request.url())) loaded.push(request.url()) })
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-relations'
  const person = (display_name, identification) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind: 'person' },
  })
  const jiang = await person('江涛', '剧作家')
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  const button = name => page.getByRole('button', { name })
  const canvas = page.locator('.story-graph canvas').first()
  await page.getByLabel('姓名或称谓', { exact: true }).fill('江涛')
  await page.getByRole('button', { name: '查找', exact: true }).click()
  await button(/江涛.*剧作家/).click()
  await button('打开关系图谱').waitFor()
  assert.equal(loaded.length, 0)
  await button('打开关系图谱').click()
  await canvas.waitFor()
  assert.ok(loaded.length)
  await button('收起关系图谱').click()
  await canvas.waitFor({ state: 'detached' })
  const lin = await person('林渡', '工程师')
  const doctor = await person('林渡', '医生')
  const add = (peer, semantic) => send(path, {
    source_id: jiang.id, target_id: peer.id, semantic, scope: '全剧', evidence: '独立设定' + peer.attributes.identification,
    condition: '仅限梦境'.repeat(20), expected_revision: 0, confirmed_setting: true, request_id: crypto.randomUUID(),
  })
  const edge = await add(lin, 'mentor')
  await button('重新查阅').click()
  await button('打开关系图谱').click()
  await canvas.waitFor()
  const info = page.getByRole('region', { name: '图谱详情' })
  await info.getByText(/江涛/).waitFor({ timeout: 4000 })
  // One neighbour sits above the centre on the first concentric ring.
  const plot = page.locator('.story-graph')
  const middle = Math.round((await plot.boundingBox()).width / 2)
  await plot.click({ position: { x: middle, y: 43 } })
  await info.getByText(/工程师/).waitFor()
  await plot.click({ position: { x: middle, y: 175 } })
  await info.getByText(edge.id).waitFor()
  await button(/林渡.*工程师/).click()
  await info.getByText(/工程师/).waitFor()
  await button(/林渡.*学生/).click()
  await info.getByText(edge.id).waitFor()
  await info.getByText('仅限梦境'.repeat(20)).waitFor()
  await info.getByText(/独立设定工程师/).waitFor()
  await button('收起关系图谱').click()
  await canvas.waitFor({ state: 'detached' })
  await button('打开关系图谱').click()
  await info.getByText(edge.id).waitFor()
  const partner = await add(doctor, 'partner')
  await button('重新查阅').click()
  await button(/林渡.*医生/).press('Enter')
  await info.getByText(/医生/).waitFor()
  await button(/林渡.*合伙人/).click()
  await info.getByText(partner.id).waitFor()
  await info.getByText(/↔/).waitFor()
  await button(/林渡.*工程师/).press('Enter')
  await info.getByText(/工程师/).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await plot.scrollIntoViewIfNeeded()
  assert.ok((await plot.boundingBox()).width <= 390)
  const width = (await plot.boundingBox()).width
  await plot.click({ position: { x: Math.round(width / 2), y: 150 } })
  await info.getByText(/江涛/).waitFor()
  assert.deepEqual(errors, [])

  // Disable networking only after the empty single-person query has completed.
  const empty = await project()
  await send('/projects/' + empty + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '独行', kind: 'person' },
  })
  const fresh = await device()
  await fresh.goto(origin + '/projects/' + empty)
  await fresh.getByText('故事资料', { exact: true }).first().click()
  await fresh.getByRole('button', { name: /独行/ }).click()
  const enter = fresh.getByRole('button', { name: '打开关系图谱' })
  await enter.waitFor()
  await fresh.context().setOffline(true)
  await enter.click()
  await fresh.getByText('图谱加载失败，请使用列表').waitFor()
  await fresh.context().setOffline(false)
  await fresh.getByRole('button', { name: '新建社会关系' }).click()
  await fresh.getByLabel('另一端身份').waitFor()
  console.log('story graph passed')
} finally { await cleanup() }
