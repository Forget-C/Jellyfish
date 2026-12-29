import assert from 'node:assert/strict'

export async function verifyLighting({ page, list, click, base, target, plan, update, send, read, endpoint, save, calls, make, names, keys }) {
  await page.goto(list)
  await click(base.name)
  for (const scene of [1, 2]) await page.getByLabel('拟交付第 ' + scene + ' 场', { exact: true }).check()
  const pending = page.waitForResponse(r => r.url().includes('/first-delivery?'))
  await click('交付并打开新画布')
  const response = await pending
  assert.ok(response.ok(), await response.text())
  const first = (await response.json()).data
  console.log(plan.id, plan.revision, first)
  await page.waitForURL('**/canvases/' + first.canvas_id)
  await page.goto(list)
  const url = endpoint(first.canvas_id)
  const rows = keys.map(key => first.added.find(row => row.shot_id === key))
  const videos = doc => rows.map(({ card_id }, i) => {
    const owner = doc.cards.find(c => c.id === card_id)
    const link = owner.productions.find(p => p.position_id === 'segment' + i)
    return doc.cards.find(c => c.id === link.model_card_id)
  })
  const initial = await read(url())
  const yard = initial.document.cards.find(card => card.id === rows[0].card_id)
  assert.equal(yard.production_positions.find(row => row.position_id === 'sound').intent, '门外雨声')
  const opening = yard.productions.find(row => row.position_id === 'opening')
  assert.equal(initial.document.cards.find(card => card.id === opening.model_card_id).prompt.segments[0].text, '院门特写')
  assert.deepEqual(rows.map(row => row.scene_id), ['yard', 'road'])
  assert.ok(rows.every((row, i) => row.position_ids.includes('segment' + i)))
  const cold = await save(url, doc => {
    doc.design_requirements = { direction: '冷白光' }
    videos(doc).forEach((card, i) => {
      assert.deepEqual(card.prompt.segments.map(s => s.text), [names[i]])
      card.prompt.segments.push({ kind: 'instruction', id: 'light', command: '画布共同要求',
        parameters: { role: 'direction', canvas_id: doc.id }, references: [] },
      { kind: 'text', id: 'end', text: '。镜头固定。' })
    })
  })
  assert.deepEqual(cold.document.cards.filter(c => c.type !== 'model.video'),
    initial.document.cards.filter(c => c.type !== 'model.video'))
  console.log('引用', cold.revision)
  const models = videos(cold.document)
  const inputs = () => Promise.all(models.map(async card => (await read(url('/cards/' + card.id + '/compile'))).text))
  const texts = lights => names.map((name, i) => name + lights[i] + '。镜头固定。')
  const shoot = async lights => {
    const expected = texts(lights)
    assert.deepEqual(await inputs(), expected)
    for (const [i, card] of models.entries()) {
      await page.goto(list)
      await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: base.name, exact: true }).click()
      await page.waitForURL('**/canvases/' + first.canvas_id)
      await make(url, card.id, expected[i], i ? 'green' : 'blue', rows[i], 'segment' + i)
    }
    await page.goto(list)
    assert.deepEqual((await read(url())).document.cards, cold.document.cards)
  }
  let lights = ['冷白光', '冷白光']
  assert.deepEqual(await inputs(), texts(lights))
  for (const [text, scope] of [['暖黄光', 'scene:road'], ['柔光', 'all']]) {
    const before = await read(url())
    assert.ok((await send(target + '/editor', { edit_token: base.edit_token, action: 'open' })).writable)
    await update({ direction: { ...plan.direction, shared: [{ targets: plan.shooting_order, text }] } })
    await send(target + '/editor', { edit_token: base.edit_token, action: 'release' })
    assert.equal((await read(target)).direction.shared[0].text, text)
    assert.deepEqual(await read(url()), before)
    await shoot(lights)
    await page.getByRole('region', { name: '已有画布' }).getByRole('button', { name: '拍摄设计' }).click()
    await click('查看设计差异')
    const area = page.getByRole('region', { name: '动态文字范围' })
    await area.getByLabel('应用范围').selectOption(scope, { timeout: 5000 })
    const next = [scope === 'all' ? text : lights[0], text]
    for (const [i, old] of texts(lights).entries()) {
      await area.getByText(old + ' → ' + texts(next)[i], { exact: false }).first().waitFor({ timeout: 5000 })
    }
    await calls()
    const waiting = page.waitForResponse(r => r.url().includes('/apply-dynamic') && r.request().method() === 'POST')
    await click('确认动态文字')
    const applied = await waiting
    assert.ok(applied.ok(), await applied.text())
    const receipt = (await applied.json()).data
    console.log(receipt)
    assert.equal(receipt.canvas_id, first.canvas_id)
    assert.equal(receipt.text, text)
    assert.deepEqual(receipt.shot_ids.toSorted(), (scope === 'all' ? keys : keys.slice(1)).toSorted())
    base.edit_token = applied.request().postDataJSON().edit_token
    const latest = await read(url())
    assert.equal(latest.revision, receipt.canvas_revision)
    assert.deepEqual(latest.document.cards, cold.document.cards)
    assert.deepEqual((await read(target)).position_prompts, plan.position_prompts)
    assert.deepEqual(latest.document.fixed_source, initial.document.fixed_source)
    assert.deepEqual(latest.document.design_requirements, { direction: '冷白光' })
    lights = next
    await shoot(lights)
  }
  await calls()
  assert.equal((await read(url('/runtime'))).runs.length, 8)
}
