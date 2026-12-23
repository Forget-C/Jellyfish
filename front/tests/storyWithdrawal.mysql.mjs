import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-withdrawal-', port: 4913, apiPort: 8913, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const person = (display_name, identification, kind = 'person') => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind },
  })
  const worker = await person('江涛', '工程师')
  const team = await person('行动队', '救援', 'group')
  const edge = await send(path, {
    source_id: worker.id, target_id: team.id, semantic: 'employed', scope: '全剧', evidence: '聘书',
    position: '顾问', start_year: 1, end_year: 5, confirmed_setting: true, expected_revision: 0,
    request_id: crypto.randomUUID(),
  })
  const open = async view => {
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByRole('button', { name: /江涛.*工程师/ }).click()
    await view.getByText('身份事实依据', { exact: true }).click()
    return view.locator('.story-evidence').first()
  }
  async function toggle(view, panel, withdrawn) {
    const details = panel.locator('details').filter({ has: view.locator('.story-source') }).first()
    if (await details.getAttribute('open') === null) await details.locator('summary').first().click()
    const [response] = await Promise.all([
      view.waitForResponse(r => r.url().endsWith('/source'), { timeout: 8000 }),
      details.getByRole('button', { name: withdrawn ? '撤回此项出处' : '补回此项出处' }).click({ timeout: 6000 }),
    ])
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    assert.equal(receipt.pending, withdrawn)
    await panel.getByText(receipt.request_id, { exact: false }).first().waitFor()
  }
  await toggle(page, await open(page), true)
  assert.deepEqual((await send(path + '/' + team.id)).items, [])
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  const panel = await open(reopened)
  await panel.locator("small").filter({ hasText: "待复核" }).first().waitFor()
  await toggle(reopened, panel, false)
  assert.equal((await send(path + '/' + team.id)).items[0].id, edge.id)
  await reopened.getByRole('button', { name: /行动队.*顾问/ }).click()
  await reopened.context().setOffline(true)
  await reopened.getByText('关系事实依据').click()
  await reopened.getByText(/暂时无法查证/).first().waitFor()
  await reopened.context().setOffline(false)
  await reopened.getByRole('button', { name: '重试读取' }).click()
  assert.equal((await send(path + '/' + worker.id)).items[0].end_year, 5)
  const box = reopened.locator('.story-evidence').nth(1)
  const url = path.replace('story-relations', 'story-evidence/relation/') + edge.id
  const end = (await send(url)).items.find(item => item.field === 'end_year')
  await box.getByLabel('核对事实').selectOption(end.id)
  await toggle(reopened, box, true)
  const period = await send(path + '/query', { identity: worker.id, year_from: 4, year_to: 4 })
  assert.equal(period.time_status[edge.id], 'unknown')
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  // 同一读者换租户后不能沿用旧路径。移除预演也要核实操作资格。
  const switchReader = async (tenant, denied = false) => {
    const control = await page.request.post(api + '/test/runtime-controls', {
      data: { subject: [tenant, 'reader'], denied_projects: denied ? [id] : [] },
    })
    assert.ok(control.ok())
    const response = await page.request.get(api + '/api/v1/users/me')
    assert.ok(response.ok())
    const { data: me } = await response.json()
    assert.equal(me.user_id, 'reader')
    assert.equal(me.tenant_id, tenant)
    assert.equal(me.is_tenant_admin, false)
  }
  await switchReader('default')
  const current = await send(url)
  const route = { identity: worker.id, peer: team.id }
  const permitted = await send(path + '/paths', route)
  assert.equal(permitted.paths[0][0].relation.id, edge.id)
  const deepLink = origin + '/projects/' + id + '?tab=story&identity=' + worker.id
  await reopened.goto(deepLink)
  await reopened.getByText(worker.id, { exact: true }).first().waitFor()
  const removal = await page.request.post(studio + '/projects/' + id + '/story-identities/remove/preview', {
    data: { identity_id: worker.id },
  })
  assert.equal(removal.status(), 403)
  for (const [tenant, status] of [['default', 403], ['other', 404]]) {
    await switchReader(tenant, tenant === 'default')
    const evidence = await page.request.get(studio + url)
    const paths = await page.request.post(studio + path + '/paths', { data: route })
    for (const denied of [evidence, paths]) {
      assert.equal(denied.status(), status)
      assert.doesNotMatch(await denied.text(), /江涛|行动队|聘书|工程师|items|total/)
    }
  }
  await switchReader('default')
  assert.deepEqual(await send(url), current)
  assert.deepEqual(await send(path + '/paths', route), permitted)
  const control = await page.request.get(api + '/test/runtime-controls')
  assert.deepEqual((await control.json()).calls, [])
  await reopened.goto(deepLink)
  await reopened.getByText(worker.id, { exact: true }).first().waitFor()
  console.log('Source withdrawal and recovery passed')
} finally {
  await cleanup()
}
