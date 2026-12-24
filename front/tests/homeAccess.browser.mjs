import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, origin, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'home-access-', port: 19231, apiPort: 18231, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const switchUser = (tenant, user, denied = []) => send(controls, { subject: [tenant, user], denied_projects: denied })
  const projects = studio + '/projects'
  const assets = studio + '/entities/actor'
  const canvases = studio + '/generation-canvases'
  const listPage = async (url, pageNumber) => send(url + '?q=清单&order=name&page_size=2&page=' + pageNumber)
  const createProject = name => send(projects, { id: randomUUID(), name, style: '真人都市' })
  const addActor = name => send(assets, { id: randomUUID(), name })
  const hidden = []
  const visible = []
  for (const n of [0, 1, 2, 3, 4, 5]) {
    const project = await createProject('清单项目' + n)
    if (n === 0 || n === 3) hidden.push(project.id)
    else visible.push(project.id)
    await addActor('清单演员' + n)
  }
  await switchUser('default', 'artist')
  for (const n of [0, 1, 2]) await send(canvases, { name: '清单画布' + n })
  await switchUser('default', 'admin')
  const chapter = randomUUID()
  await send(studio + '/chapters', { project_id: hidden[0], id: chapter, title: '仅原项目', index: 1, raw_text: '隐藏' })
  await send(studio + '/chapters/' + chapter + '/canvases?project_id=' + hidden[0] + '&request_id=' + randomUUID(), {})
  await send(canvases, { name: '其他成员的清单' })
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: visible[0], usage_kind: 'upload', source_ref: 'visible',
    file: { name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCFgAAAHUASELh2rEAAAAAElFTkSuQmCC', 'base64') },
  } })
  assert.equal(uploaded.status(), 201, await uploaded.text())
  const file = studio + '/files/' + (await uploaded.json()).data.id
  await send(file, { usage: { project_id: hidden[0], usage_kind: 'upload', source_ref: 'private' } }, 'PATCH')
  await switchUser('other', 'admin')
  await createProject('清单项目1')
  await addActor('清单演员1')
  await send(canvases, { name: '其他租户的清单' })

  await switchUser('default', 'artist')
  assert.equal((await listPage(projects, 1)).pagination.total, 6)
  assert.equal((await send(file)).usages.length, 2)
  await page.goto(origin)
  await page.getByText(/^清单项目/).first().waitFor()
  await switchUser('default', 'artist', hidden)
  const recent = page.waitForResponse(r => r.url().endsWith('/home/recent-canvases'))
  const library = page.waitForResponse(r => r.url().endsWith('/home/recent-assets'))
  await page.reload()
  const detail = await send(file)
  assert.deepEqual(detail.usages.map(item => item.source_ref), ['visible'])
  assert.ok(!JSON.stringify(detail).includes(hidden[0]))
  await page.locator('.home-project-link').nth(2).waitFor()
  assert.doesNotMatch((await page.locator('.home-project-link').allTextContents()).join(), /清单项目[03]/)
  const own = await send(canvases + '?q=清单')
  assert.equal(own.pagination.total, 3)
  const rows = (await (await recent).json()).data
  assert.deepEqual(rows.map(row => row.id), own.items.map(row => row.id))
  await page.locator('.home-canvas-card').nth(2).waitFor()
  assert.deepEqual(await page.locator('.home-canvas-card h3').allTextContents(), rows.map(row => row.name))
  const assetRows = (await (await library).json()).data
  assert.deepEqual(assetRows.map(row => row.name).sort(), [0, 1, 2, 3, 4, 5].map(n => '清单演员' + n))
  for (const [url, prefix, numbers] of [[projects, '清单项目', [1, 2, 4, 5]], [assets, '清单演员', [0, 1, 2, 3, 4, 5]]]) {
    for (let i = 0; i < numbers.length; i += 2) {
      const result = await listPage(url, 1 + i / 2)
      assert.equal(result.pagination.total, numbers.length)
      assert.deepEqual(result.items.map(item => item.name), numbers.slice(i, i + 2).map(n => prefix + n))
    }
  }
  assert.equal((await send(projects + '?q=清单项目0')).pagination.total, 0)
  assert.equal((await page.request.get(projects + '/' + hidden[0])).status(), 403)
  await page.goto(origin + '/projects')
  await page.getByText('清单项目1', { exact: true }).first().waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /清单项目[03]/)
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: '清单演员1', exact: true }).first().waitFor()
  const search = page.locator('.management-tools input:visible')
  await search.fill('清单演员1')
  await search.press('Enter')
  await page.getByText('匹配 1 项', { exact: true }).waitFor()
  await page.getByText('清单演员1', { exact: true }).first().waitFor()
} finally {
  await cleanup()
}
