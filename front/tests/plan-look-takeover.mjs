import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

export async function compete({ page, device, url, plan, first, candidate, output, read }) {
  const claim = tab => tab.getByRole('button', { name: '接管方案' })
  const name = tab => tab.getByLabel('方案名称')
  const put = request => request.url() === first.target && request.method() === 'PUT'
  // 在同章另开画布，前后用同一画布窗口核对编辑轮次。
  const chapter = first.target.split('/shooting-plans/')[0]
  const { raw_text, project_id } = await read(chapter)
  const canvas = chapter + '/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=' + project_id
  const created = await page.request.put(canvas + query, { data: {
    revision: 0, stage: 'configure', source_version: createHash('sha256').update(raw_text).digest('hex'),
    scenes: [{ id: 'opening', title: '开场', span: { start: 0, end: raw_text.length } }],
  } })
  console.log(await created.text())
  assert.ok(created.ok())
  const headers = { 'X-Storyboard-Window': crypto.randomUUID() }
  const editor = async action => {
    const reply = await page.request.post(canvas + '/editor' + query, { headers, data: { action } })
    console.log(JSON.stringify({ canvas, action, reply: await reply.json() }))
    return (await reply.json()).data
  }
  const original = await editor('open')
  assert.ok(original.editable)
  const tabs = await Promise.all([device(), device()])
  await Promise.all(tabs.map(async tab => {
    tab.setDefaultTimeout(10000)
    await tab.goto(url)
    await tab.getByRole('button', { name: plan.name, exact: true }).click()
    await claim(tab).waitFor()
  }))
  // 延后原窗口的真实自动保存，直至新窗口取得编辑权并输入新用途。
  const release = Promise.withResolvers()
  let writes = 0
  await page.route(first.target, async route => {
    if (put(route.request())) {
      writes++
      await release.promise
    }
    await route.continue()
  })
  try {
    await Promise.all([page.waitForRequest(put), name(page).fill('原窗口未存文字')])
    const receipts = await Promise.all(tabs.map(async tab => {
      const [reply] = await Promise.all([
        tab.waitForResponse(r => r.url().endsWith('/editor') && r.request().postDataJSON()?.action === 'takeover'),
        claim(tab).click(),
      ])
      return { expected: reply.request().postDataJSON().expected, ...(await reply.json()).data }
    }))
    console.log(JSON.stringify({ receipts }))
    assert.ok(receipts[0].expected)
    assert.equal(receipts[0].version, receipts[1].version)
    assert.equal(receipts[0].expected, receipts[1].expected)
    assert.equal(receipts.filter(r => r.writable).length, 1)
    const winner = tabs[receipts.findIndex(r => r.writable)]
    const loser = tabs.find(tab => tab !== winner)
    await claim(page).waitFor()
    assert.ok(await name(loser).isDisabled())
    assert.ok(await name(page).isDisabled())
    await winner.getByRole('button', { name: /选用定妆照.*林渡/ }).first().click()
    await winner.locator('figure').filter({ hasText: '多人' }).filter({ hasText: candidate.id }).getByRole('radio').check()
    const purpose = winner.getByLabel('参考用途')
    await purpose.fill('接管后选用')
    const stale = page.waitForResponse(r => put(r.request()))
    release.resolve()
    const rejected = await stale
    assert.equal(rejected.status(), 409)
    await page.getByRole('button', { name: '核对并复制输入' }).click()
    assert.match(await page.getByLabel('本窗口输入').inputValue(), /原窗口未存文字/)
    assert.ok(await page.getByRole('button', { name: '保存方案', exact: true }).isDisabled())
    await page.screenshot({ path: output + '/paused.png' })
    assert.equal(await purpose.inputValue(), '接管后选用')
    await winner.screenshot({ path: output + '/winner.png' })
    const [saved] = await Promise.all([
      winner.waitForResponse(r => put(r.request())),
      winner.getByRole('button', { name: '保存到本次出镜' }).click(),
    ])
    assert.ok(saved.ok(), await saved.text())
    const current = (await saved.json()).data
    assert.equal(current.revision, plan.revision + 1)
    assert.equal(current.name, plan.name)
    const selected = current.production_objects.find(row => row.id === 'script:lin').uses[0].look_photo
    assert.equal(selected.purpose, '接管后选用')
    const oldWrite = await page.request.put(first.target, { data: rejected.request().postDataJSON() })
    console.log(JSON.stringify({ replay: await oldWrite.json(), status: oldWrite.status() }))
    assert.equal(oldWrite.status(), 409)
    assert.deepEqual(await read(first.target), current)
    assert.deepEqual(await editor('check'), original)
    assert.equal(writes, 1)
    return current
  } finally {
    release.resolve()
  }
}
