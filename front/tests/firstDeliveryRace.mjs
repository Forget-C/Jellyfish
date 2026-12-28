import assert from 'node:assert/strict'

const click = (page, name) => page.getByRole('button', { name, exact: true }).click()

// 只暂停浏览器的真实请求，两个窗口各自申请编辑权。
async function holdDelivery(page, url, plan, scene, takeover = false) {
  await page.goto(url)
  await click(page, plan.name)
  if (takeover) await click(page, '接管方案')
  await page.getByText('本窗口正在编辑', { exact: true }).waitFor()
  await page.getByLabel('拟交付第 ' + scene + ' 场', { exact: true }).check()
  const match = target => target.pathname.endsWith('/first-delivery')
  const held = Promise.withResolvers()
  await page.route(match, route => held.resolve(route), { times: 1 })
  await click(page, '交付并打开新画布')
  const route = await Promise.race([held.promise, new Promise((_, reject) => {
    setTimeout(() => reject(new Error('首交请求未发出')), 10000).unref()
  })])
  return {
    body: route.request().postDataJSON(),
    async release() {
      const result = page.waitForResponse(r => r.request() === route.request())
      await route.continue()
      return result
    },
  }
}

export async function checkFirstRace({ device, studio, url, path, query, send, read, makeSingle, scenes, objects, file }) {
  const plans = path + '/shooting-plans'
  const samples = []
  for (const name of ['同范围甲', '同范围乙', '异范围甲', '异范围乙', '首交优先', '同步优先']) {
    samples.push(await makeSingle(plans + '/' + crypto.randomUUID(), name))
  }
  const left = await device()
  const right = await device()
  const usage = await read(file)
  let current
  for (const [index, sample] of samples.entries()) {
    let plan = sample
    const endpoint = plans + '/' + plan.id
    const lookup = op => read(endpoint + '/delivery-receipts/' + op.body.request_id + query)
    const before = await read(path)
    const [a, b] = index % 2 ? [right, left] : [left, right]
    if (index === 4) {
      scenes[0].participants[0].name = '新掌柜'
      scenes[0].participants[0].object_id = 'other'
      scenes[0].items[0].text = '夜幕降临。'
      scenes[0].items[1].text = '快离开。'
      current = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
    }
    const first = await holdDelivery(a, url, plan, index === 3 ? 5 : 1)
    let winner = first
    let success
    if (!current) {
      winner = await holdDelivery(b, url, plan, index === 2 ? 5 : 1, true)
      const pair = index % 2 ? [winner, first] : [first, winner]
      const results = await Promise.all(pair.map(op => op.release()))
      success = results[pair.indexOf(winner)]
      const failed = results[pair.indexOf(first)]
      assert.equal(failed.status(), 409)
      assert.match(await failed.text(), /编辑权已变化/)
      await click(a, '重新核对交付范围')
      await a.getByText('请重新打开方案核对交付结果').waitFor()
      assert.equal(await lookup(first), null)
    } else {
      // 同一窗口在有效编辑期内提交两种操作，确保命中版本和配对检查。
      const { edit_token, revision, basis_version } = first.body
      const sync = confirm => a.request.post(endpoint + '/sync', { data: {
        edit_token, revision, basis_version, chapter_version: current.basis_version, confirm,
      } })
      assert.equal((await sync(false)).status(), 200)
      if (index === 5) {
        assert.equal((await sync(true)).status(), 200)
        const stale = await first.release()
        assert.equal(stale.status(), 409)
        assert.match(await stale.text(), /方案或交付状态已变化/)
        assert.equal(await lookup(first), null)
        const synced = await read(endpoint)
        assert.equal(synced.revision, plan.revision + 1)
        assert.equal(synced.basis_version, current.basis_version)
        assert.deepEqual(synced.structured_script, current.structured_script)
        assert.equal(synced.first_delivery ?? null, null)
        assert.equal((await read(path)).canvas_count, before.canvas_count)
        console.log(plan.name, plan.id, first.body.request_id, synced.basis_version, synced.revision)
        await a.getByText('交付未生效', { exact: true }).waitFor()
        plan = synced
        winner = await holdDelivery(b, url, plan, 5, true)
        success = await winner.release()
      } else {
        // 首交成功后页面会自动释放编辑权。让已预览的确认先到达，单独验证固定稿保护。
        const leave = Promise.withResolvers()
        await a.route(target => target.pathname.endsWith(plan.id + '/editor'), async route => {
          if (route.request().postDataJSON()?.action === 'release') await leave.promise
          await route.continue()
        })
        try {
          success = await first.release()
          const stale = await sync(true)
          assert.equal(stale.status(), 409)
          assert.match(await stale.text(), /已固定剧本/)
        } finally {
          leave.resolve()
        }
      }
    }
    assert.equal(success.status(), 200, await success.text())
    const receipt = (await success.json()).data
    assert.deepEqual(await lookup(winner), receipt)
    assert.deepEqual(await read(endpoint), { ...plan, first_delivery: receipt })
    assert.equal(receipt.scene_id, winner.body.scene_id)
    assert.equal(receipt.basis_version, plan.basis_version)
    assert.deepEqual(receipt.added.map(row => row.shot_id), [winner.body.shot_id])
    assert.deepEqual(receipt.omitted.map(row => row.shot_id), plan.shots.filter(s => s.id !== winner.body.shot_id).map(s => s.id))
    const summary = (await read(plans)).filter(row => row.id === plan.id)
    assert.equal(summary.length, 1)
    assert.deepEqual(summary[0].first_delivery, receipt)
    assert.equal(summary[0].delivered_scene_count, 1)
    const after = await read(path)
    assert.equal(after.canvas_count, before.canvas_count + 1)
    assert.equal(after.undelivered_count, before.undelivered_count - 1)
    const canvas = studio + '/generation-canvases/' + receipt.canvas_id
    const saved = await read(canvas + query)
    assert.equal(saved.revision, 1)
    const fixed = saved.document.fixed_source
    assert.equal(fixed.shooting_plan_id, plan.id)
    assert.deepEqual(Object.keys(fixed.shot_basis), [receipt.card_id])
    assert.deepEqual(fixed.shot_basis[receipt.card_id].items, receipt.scene_id === 'yard'
      ? { mist: '清晨，薄雾漫过空院。', line: '快进来。' } : { a5: '敲门 5' })
    assert.deepEqual((await read(canvas + '/runtime' + query)).runs, [])
    console.log(plan.name, plan.id, first.body.request_id, winner.body.request_id, receipt.canvas_id, receipt.card_id, receipt.scene_id)
  }
  assert.deepEqual(await read(file), usage)
}
