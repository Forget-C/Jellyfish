import assert from 'node:assert/strict'

export async function changeDuringDelivery({ submission, device, page, api, studio, send, read, plan, controls, count, task_id, first, candidate, usual, portrait, url, open, button, output, prompt }) {
  const calls = async () => (await send(controls)).media_calls
  for (let n = 0; n < 100 && (await calls()).length === count; n++) await page.waitForTimeout(100)
  assert.equal((await calls()).at(-1).body.prompt, prompt)
  const takeover = process.env.LATE_CASE === 'takeover'
  await page.goto('about:blank')
  await page.goto(url)
  await button(plan.name).click()
  const claim = button('接管方案')
  await claim.or(page.locator('button[aria-label^="选用定妆照"]:enabled')).first().waitFor()
  if (await claim.isVisible()) await claim.click()
  const switching = process.env.LATE_CASE === 'switch'
  const save = async label => {
    const [receipt] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target),
      button(label).click(),
    ])
    assert.ok(receipt.ok(), await receipt.text())
    return (await receipt.json()).data
  }
  let current = plan
  if (process.env.LATE_CASE === 'member') {
    const { memberTakeover } = await import('./plan-look-member.mjs')
    current = await memberTakeover({ device, url, plan, first, candidate, output, read, submission, send, controls, studio })
  } else if (takeover) {
    const { compete } = await import('./plan-look-takeover.mjs')
    current = await compete({ page, device, url, plan, first, candidate, output, read })
  } else if (process.env.LATE_CASE === 'cast') {
    await button('方案选角').click()
    const dialog = page.getByRole('dialog', { name: '选择本项目演员' })
    await dialog.getByPlaceholder('搜索演员').fill('张晨')
    await dialog.getByRole('radio', { name: new RegExp(usual.id) }).check()
    current = await save('确认方案选角')
    assert.equal(current.plan_cast[Object.keys(plan.plan_cast)[0]].id, usual.id)
    await page.getByText('选角差异', { exact: true }).first().waitFor()
  } else if (process.env.LATE_CASE === 'select') {
    await open()
    await page.locator('figure').filter({ hasText: '多人' }).filter({ hasText: candidate.id }).getByRole('radio').check()
    await page.getByLabel('参考用途').fill('后来选用')
    current = await save('保存到本次出镜')
    assert.equal(current.revision, plan.revision + 1)
  } else {
    await page.getByLabel('本次工作第 1 场').check()
    await page.getByLabel('本次工作第 2 场').check()
    await page.getByLabel('本次工作第 1 场').uncheck()
    await page.getByLabel('本次工作第 2 场').scrollIntoViewIfNeeded()
  }
  if (takeover || process.env.LATE_CASE === 'cast') {
    const photos = studio + '/entities/actor/' + candidate.id + '/images'
    const [original] = (await read(photos)).items
    const next = await portrait(candidate, 'cyan', 'LEFT')
    await send(photos + '/' + next.id, {
      is_primary: true, expected_choice: { file_id: next.file_id, view_angle: 'LEFT', primary: original.id },
    }, 'PATCH')
    assert.equal((await read(photos)).items.find(row => row.is_primary).id, next.id)
  }
  console.log(JSON.stringify({ action: process.env.LATE_CASE, current }))
  assert.deepEqual(await read(first.target), current)
  await page.screenshot({ path: output + '/changed.png' })
  await send(controls, { media_hold: false })
  for (let n = 0; n < 100; n++) {
    const result = await read(api + '/api/v1/film/tasks/' + task_id + '/result')
    if (result.outputs?.[0]?.delivery_status === 'published') {
      if (process.env.LATE_CASE === 'member') assert.equal(result.initiator_user_id, 'admin')
      if (switching) {
        assert.ok(await page.getByLabel('本次工作第 2 场').isChecked())
        assert.ok(!await page.getByLabel('本次工作第 1 场').isChecked())
      }
      return current
    }
    await page.waitForTimeout(200)
  }
  assert.fail('原任务未交付')
}
