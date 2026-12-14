import { chooseMemberReference } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-independent-', port: 4977, apiPort: 8977,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const parts = ['甲组。男人。', '乙组。林医生。', '甲组。爸爸。']
  const text = parts.join('')
  let end = 0
  const scenes = parts.map((part, i) => ({ id: 's' + i, title: '场景' + i, selected: true,
    span: { start: end, end: end += part.length } }))
  const chapters = studio + '/chapters'
  await send(chapters, { id: 'independent', project_id: 'canvas-project', index: 0, title: '身份', raw_text: text })
  const button = name => page.getByRole('button', { name, exact: true })
  {
    const id = crypto.randomUUID()
    const path = chapters + '/grouping/storyboard-drafts/' + id
    const query = '?project_id=canvas-project'
    const longName = '穿着雨衣手持旧式照相机站在候车室门口的陌生人'
    const parts = ['甲组。Ａｌｅｘ１。Alex2。' + longName + '。', '乙组。alex1。医生。', '甲组。ALEX1。男医生。']
    const text = parts.join('')
    let end = 0
    await send(chapters, { id: 'grouping', project_id: 'canvas-project', index: 1, title: '分组', raw_text: text })
    const draft = await send(path + query, { revision: 0, stage: 'configure',
      scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
        span: { start: end, end: end += part.length } })),
      source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
    await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
      targets: { s0: null, s1: null, s2: null } })
    const review = path + '/cross-scene-objects' + query
    let before
    for (let i = 0; i < 80; i++) {
      before = await send(review)
      if (before.items.length === 7) break
      await delay(150)
    }
    assert.equal(before.items.length, 7)
    const unconfirmed = await page.request.patch(path + '/story-names/' + before.items[0].candidate.id + query,
      { data: { revision: before.revision, name: '禁止命名' } })
    assert.equal(unconfirmed.status(), 409)
    const opened = page.waitForRequest(request => request.url().includes('/editor?'))
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=grouping&draft=' + id + '&step=configure')
    const entry = button('全场对象管理')
    await entry.getByText('1', { exact: true }).waitFor({ timeout: 5000 })
    const headers = { 'X-Storyboard-Window': (await opened).headers()['x-storyboard-window'] }
    const ambiguous = before.items.filter(row => ['Ａｌｅｘ１', 'alex1', 'ALEX1'].includes(row.candidate.name))
    assert.deepEqual(ambiguous.map(row => row.reason_code), Array(3).fill('identity_unconfirmed'))
    const candidate = ambiguous[0]
    const unsafe = await page.request.post(review, { headers, data: { revision: before.revision, safe_only: true,
      decisions: { [candidate.candidate.id]: { task_id: candidate.task_id, story_id: candidate.candidate.id } } } })
    assert.equal(unsafe.status(), 409)
    const local = await page.request.put(path + '/context' + query, { headers, data: { revision: before.revision,
      scene_id: 's0', scope: 'references', object_action: 'adopt', object_task: candidate.task_id,
      choices: { [candidate.candidate.id]: null } } })
    assert.equal(local.status(), 409)
    const variant = page.getByLabel('选择Ａｌｅｘ１')
    await variant.waitFor()
    assert.ok(!await variant.isChecked())
    await entry.click()
    const groups = page.getByRole('navigation', { name: '对象分组' })
    await page.getByText('已采用 0 · 未采用 7').waitFor()
    assert.ok(await button('确认采用（4）').isDisabled())
    await page.getByText('已选 3 个对象').waitFor()
    assert.equal(await groups.locator('button[aria-current]').count(), 5)
    await page.getByText('待核对 1', { exact: true }).click()
    assert.equal(await groups.locator('button[aria-current]').count(), 1)
    await page.getByText('全部 5', { exact: true }).click()
    const first = groups.locator('button[aria-current]').first()
    assert.match(await first.innerText(), /Ａｌｅｘ１/)
    assert.match(await first.innerText(), /3 场/)
    assert.match(await first.innerText(), /待核对/)
    assert.equal(await button('修改故事身份名称').count(), 0)
    assert.equal(await first.getAttribute('aria-current'), 'true')
    assert.equal(await groups.locator('button[aria-current]').getByRole('img').count(), 0)
    const frame = await groups.boundingBox()
    assert.ok(frame.width >= 288 && frame.width <= 320)
    const cards = page.getByRole('article')
    assert.equal((await cards.first().boundingBox()).x - frame.x - frame.width, 16)
    assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))),
      ['场景0 · Ａｌｅｘ１', '场景1 · alex1', '场景2 · ALEX1'])
    const members = page.getByRole('region', { name: '场次成员' })
    assert.ok(await members.isVisible())
    for (const [width, columns] of [[599, 1], [600, 2], [959, 2], [960, 3]]) {
      for (let i = 0; i < 7; i++) {
        const delta = width - Math.floor((await members.boundingBox()).width)
        if (!delta) break
        await page.setViewportSize({ width: page.viewportSize().width + delta, height: 900 })
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      }
      assert.equal(Math.floor((await members.boundingBox()).width), width)
      const rects = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
      assert.equal(new Set(rects.map(rect => rect.x)).size, columns)
      assert.equal(new Set(rects.map(rect => rect.height)).size, 1)
      assert.ok(await cards.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth)))
    }
    const initialWidth = page.viewportSize().width
    const firstTitle = cards.first().getByRole('heading', { name: '第 1 场 · 场景0' })
    assert.ok(await firstTitle.isVisible())
    const source = cards.first().getByRole('button', { name: '查看原文' })
    const geometry = async () => Promise.all([cards.first(), firstTitle, source].map(node => node.boundingBox()))
    const baseline = await geometry()
    assert.equal((await source.boundingBox()).height, 24)
    assert.equal((await button('清除筛选').boundingBox()).height, 28)
    assert.equal((await button('确认采用（4）').boundingBox()).height, 32)
    await source.click()
    assert.equal(await page.getByRole('region', { name: '对象依据原文' }).textContent(), parts[0])
    await source.click()
    await chooseMemberReference(page, '场景0 · Ａｌｅｘ１', '已有角色')
    const linked = await send(review)
    assert.equal(linked.items[0].asset_id, 'object-browser-character')
    assert.equal(linked.items[0].adopted, false)
    assert.equal(linked.items[0].story_id, before.items[0].story_id)
    const photo = cards.first().getByRole('img', { name: '已有角色' })
    const image = await photo.boundingBox()
    assert.ok(image.width >= 96 && image.width <= 112 && image.height === image.width)
    const placeholder = await cards.nth(1).getByLabel('暂无参考图').boundingBox()
    assert.equal(placeholder.width, image.width)
    assert.equal(placeholder.height, image.height)
    assert.deepEqual(await geometry(), baseline)
    await cards.first().getByRole('button', { name: /^更多操作：/ }).click()
    await page.getByRole('menuitem', { name: '清除关联' }).click()
    await photo.waitFor({ state: 'hidden' })
    assert.deepEqual(await geometry(), baseline)
    await page.setViewportSize({ width: 1024, height: 440 })
    const lastSource = cards.last().getByRole('button', { name: '查看原文' })
    await lastSource.scrollIntoViewIfNeeded()
    assert.ok(await lastSource.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight))
    await page.setViewportSize({ width: 683, height: 384 })
    await lastSource.scrollIntoViewIfNeeded()
    assert.ok(await lastSource.evaluate(node => {
      const rect = node.getBoundingClientRect()
      return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }))
    await lastSource.click()
    assert.equal(await page.getByRole('region', { name: '对象依据原文' }).textContent(), '甲组。ALEX1。男医生。')
    await lastSource.click()
    await page.setViewportSize({ width: initialWidth, height: 900 })
    const search = page.getByRole('textbox', { name: '搜索跨场对象' })
    await search.fill('旧式照相机')
    assert.equal(await groups.locator('button[aria-current]').count(), 1)
    await groups.getByText(longName, { exact: true }).waitFor()
    await search.fill('没有这个人')
    await page.getByText('没有匹配的对象').waitFor()
    await button('清除筛选').click()
    assert.equal(await groups.locator('button[aria-current]').count(), 5)
    await groups.getByRole('button', { name: /男医生/ }).click()
    assert.equal(await cards.count(), 0)
    await page.getByRole('heading', { name: '男医生 / 第 3 场 · 场景2' }).waitFor()
    assert.deepEqual((await send(review)).items, before.items)
    await button('关闭').click()
    await groups.waitFor({ state: 'hidden' })

    const manualId = crypto.randomUUID()
    const manual = chapters + '/grouping/storyboard-drafts/' + manualId
    let saved = await send(manual + query, { revision: 0, stage: 'configure', scenes: draft.scenes,
      source_version: draft.source_version }, 'PUT')
    for (const [scene, kind] of [['s0', 'prop'], ['s0', 'character'], ['s1', 'character'], ['s2', 'scene']]) {
      const key = crypto.randomUUID()
      const portrait = kind === 'character'
      saved = await send(manual + '/context' + query, { revision: saved.revision, scene_id: scene, scope: 'object',
        object_id: key, object_action: 'add', object_name: '阿青', object_kind: kind,
        choices: { [key]: portrait ? 'object-browser-character' : null },
        expected_images: portrait ? { [key]: 'object-browser-image' } : {} }, 'PUT')
    }
    const actor = saved.contexts.s0.objects.find(row => row.kind === 'character')
    saved = await send(manual + '/context' + query, { revision: saved.revision, scene_id: 's0', scope: 'object',
      object_id: actor.id, object_action: 'refresh', object_name: '本场称呼', choices: { [actor.id]: actor.asset_id },
      expected_images: { [actor.id]: actor.image_file_id } }, 'PUT')
    assert.equal(saved.story_names[actor.id], '阿青')
    assert.equal(saved.contexts.s0.objects.find(row => row.id === actor.id).name, '本场称呼')
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=grouping&draft=' + manualId + '&step=configure')
    await button('全场对象管理').click()
    await page.getByText('已采用 4 · 未采用 0').waitFor()
    assert.equal(await groups.locator('button[aria-current]').count(), 4)
    await page.getByText('待核对 0', { exact: true }).waitFor()
    assert.equal(await groups.locator('button[aria-current]').getByRole('img').count(), 0)
    const names = await groups.locator('button[aria-current]').allInnerTexts()
    assert.match(names[0], /人物.*首见第 1 场/)
    assert.match(names[1], /人物.*首见第 2 场/)
    assert.match(names[2], /场所/)
    assert.match(names[3], /道具/)
    assert.ok(names.every(name => !name.includes('已确认身份') && !name.includes('待核对')))
    await groups.locator('button[aria-current]').nth(1).click()
    await page.getByRole('heading', { name: '阿青 / 第 2 场 · 场景1' }).waitFor()
    assert.equal(await cards.count(), 0)
    assert.equal(await page.getByRole('region', { name: '对象详情' }).getByRole('checkbox').count(), 0)
    await button('关闭').click()
  }
  for (const mode of ['本场选择', '本场详情', '全场', '放弃首场']) {
    const id = crypto.randomUUID()
    const path = chapters + '/independent/storyboard-drafts/' + id
    const query = '?project_id=canvas-project'
    const draft = await send(path + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
    await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
      targets: { s0: null, s1: null, s2: null } })
    const review = path + '/cross-scene-objects' + query
    let rows
    for (let i = 0; i < 80; i++) {
      rows = await send(review)
      if (rows.items.length === 3) break
      await delay(150)
    }
    assert.equal(rows.items.length, 3)
    const story = rows.items[0].candidate.id
    await send(path + '/candidate-edits' + query, { revision: rows.revision,
      changes: Object.fromEntries(rows.items.map(row => [row.scene_id, { task_id: row.task_id,
        items: { [row.candidate.id]: { story_id: story, selected: row.scene_id === 's1' } } }])) }, 'PUT')
    const confirmed = await send(path + query)
    assert.equal(confirmed.story_names[story], '男人')
    if (mode === '全场') {
      for (const [revision, name, status] of [[confirmed.revision, '  ', 422], [confirmed.revision, '长'.repeat(256), 422],
        [rows.revision, '过期名字', 409]]) {
        const invalid = await page.request.patch(path + '/story-names/' + story + query, { data: { revision, name } })
        assert.equal(invalid.status(), status)
      }
    }
    if (mode === '放弃首场') {
      await send(path + '/context' + query, { scope: 'references', scene_id: 's0', object_action: 'discard',
        object_task: rows.items[0].task_id, revision: (await send(review)).revision }, 'PUT')
      assert.deepEqual((await send(review)).items.map(row => row.story_id), [story, story])
    }
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=independent&draft=' + id + '&step=configure')
    if (mode === '全场' || mode === '放弃首场') {
      await button('全场对象管理').click()
      await page.getByLabel('选择场景1 · 林医生').waitFor()
      const rename = button('修改故事身份名称')
      const groups = page.getByRole('navigation', { name: '对象分组' })
      await groups.locator('button[aria-current]').filter({ hasText: '男人' }).waitFor({ timeout: 5000 })
      if (mode === '全场') {
        const input = page.getByRole('textbox', { name: '故事身份名称', exact: true })
        await rename.click({ timeout: 5000 })
        await input.fill('临时名字')
        await input.press('Escape')
        assert.equal((await send(path + query)).revision, confirmed.revision)
        const persisted = async action => {
          const response = page.waitForResponse(res => res.url().includes('/story-names/') && res.request().method() === 'PATCH')
          await action()
          const result = await response
          assert.ok(result.ok(), await result.text())
        }
        await rename.click()
        await persisted(async () => {
          await button('选用本场称呼').click()
          await page.getByRole('menuitem', { name: '爸爸', exact: true }).click()
        })
        await groups.locator('button[aria-current]').filter({ hasText: '爸爸' }).waitFor()
        await rename.click()
        await input.fill('林先生')
        await persisted(() => input.press('Enter'))
        await groups.locator('button[aria-current]').filter({ hasText: '林先生' }).waitFor()
        await rename.click()
        await input.fill('林舟')
        await persisted(() => input.blur())
        await page.reload()
        await groups.locator('button[aria-current]').filter({ hasText: '林舟' }).waitFor()
        const latest = await send(path + query)
        assert.equal(latest.story_names[story], '林舟')
        assert.equal(latest.revision, confirmed.revision + 3)
        assert.deepEqual(latest.candidate_edits, confirmed.candidate_edits)
        assert.deepEqual(latest.contexts, confirmed.contexts)
        const renamed = await send(review)
        assert.deepEqual(renamed.assets, rows.assets)
        assert.deepEqual(renamed.items.map(row => row.candidate.name), ['男人', '林医生', '爸爸'])
        const before = await send(review)
        const search = page.getByRole('textbox', { name: '搜索跨场对象' })
        await search.fill('林舟')
        assert.equal(await page.getByRole('article').count(), 3)
        await search.fill('林医生')
        for (const [label, option] of [['全部类型', '人物'], ['所属场次', '场景1'], ['处理状态', '待采用']]) {
          await page.getByLabel(label, { exact: true }).click()
          await page.getByText(option, { exact: true }).last().click()
        }
        assert.equal(await page.getByRole('article').count(), 3)
        assert.equal(await page.getByText('匹配筛选', { exact: true }).count(), 1)
        await page.getByRole('article', { name: '场景1 · 林医生' }).getByText('匹配筛选').waitFor()
        assert.deepEqual(await send(review), before)
        await button('清除筛选').click()
        assert.equal(await page.getByText('匹配筛选', { exact: true }).count(), 0)
        await button('展开成员').click()
        await button('定位场景0 · 男人').click()
        const detail = page.getByRole('region', { name: '对象详情' })
        const title = detail.getByRole('textbox', { name: '本场名称' })
        const description = detail.getByRole('textbox', { name: '本场描述' })
        const edits = []
        page.on('response', res => { if (res.url().includes('/candidate-edits?')) edits.push(res.status()) })
        const firstStage = page.waitForRequest(req => req.url().includes('/candidate-edits?'))
        const release = Promise.withResolvers()
        await page.route('**/candidate-edits?*', async route => {
          await release.promise
          await route.continue()
        }, { times: 1 })
        await title.fill('  戴眼镜的男人  ')
        await button('定位场景2 · 爸爸').click()
        try {
          await detail.getByRole('heading', { name: /场景2/ }).waitFor({ timeout: 3000 })
          await firstStage
          await description.fill('深蓝色衬衣')
          await description.fill('白衬衣，戴眼镜')
          await button('定位场景1 · 林医生').click()
          await detail.getByRole('heading', { name: /场景1/ }).waitFor({ timeout: 3000 })
        } finally {
          release.resolve()
        }
        await button('定位场景0 · 戴眼镜的男人').waitFor()
        const finalStage = page.waitForResponse(res => res.url().includes('/candidate-edits?') && res.request().postData()?.includes('推门走进房间'))
        await description.fill('走进房间')
        await description.fill('推门走进房间')
        assert.ok((await finalStage).ok())
        assert.deepEqual(edits, [200, 200, 200])
        await page.getByText('已暂存', { exact: true }).waitFor()
        await button('定位原文').click()
        const original = detail.getByRole('textbox', { name: '对象依据原文' })
        await original.and(page.locator(':focus')).waitFor()
        assert.equal(await original.inputValue(), text)
        assert.equal(await original.evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd)), '林医生。')
        await button('收起原文').click()
        await title.fill('很'.repeat(256))
        assert.equal((await title.inputValue()).length, 255)
        await title.fill('  ')
        await button('定位场景2 · 爸爸').click()
        await detail.getByRole('heading', { name: /场景2/ }).waitFor({ timeout: 3000 })
        assert.equal(await button('确认采用（1）').isDisabled(), true)
        assert.equal((await send(review)).items[1].candidate.name, '林医生')
        await button('定位场景1 · 林医生').click()
        assert.equal(await title.inputValue(), '  ')
        await page.route('**/candidate-edits?*', route => {
          const body = route.request().postDataJSON()
          return route.continue({ postData: JSON.stringify({ ...body, revision: body.revision - 1 }) })
        }, { times: 1 })
        await title.fill('林大夫')
        await button('定位场景2 · 爸爸').click()
        await page.getByText('暂存失败 · 1', { exact: true }).waitFor({ timeout: 5000 })
        await description.fill('白衬衣，戴眼镜和手表')
        const savedOther = page.waitForResponse(res => res.url().includes('/candidate-edits?') && res.ok())
        await button('定位场景1 · 林医生').click()
        await savedOther
        assert.equal(await title.inputValue(), '林大夫')
        assert.equal((await send(review)).items[1].candidate.name, '林医生')
        await button('重试暂存').click()
        await button('定位场景1 · 林大夫').waitFor()
        await page.reload()
        await groups.locator('button[aria-current]').filter({ hasText: '林舟' }).waitFor()
        const reloaded = await send(review)
        assert.deepEqual(reloaded.items.map(row => row.candidate.name), ['戴眼镜的男人', '林大夫', '爸爸'])
        assert.equal(reloaded.items[1].candidate.description, '推门走进房间')
        assert.equal(reloaded.items[2].candidate.description, '白衬衣，戴眼镜和手表')
        assert.deepEqual(reloaded.items.map(row => row.selected), [false, true, false])
        const stored = await send(path + query)
        assert.deepEqual(stored.contexts, confirmed.contexts)
        assert.deepEqual(stored.runs, confirmed.runs)
        assert.equal(stored.raw_text, text)
      }
      assert.ok(await button('确认采用（1）').isEnabled(), mode)
      await button('确认采用（1）').click()
      await page.getByText(mode === '全场' ? '已采用 1 · 未采用 2' : '已采用 1 · 未采用 1').waitFor()
    } else {
      await button('查看场次 · 场景1').click()
      if (mode === '本场详情') await button('查看林医生详情').click()
      const response = page.waitForResponse(res => res.url().includes('/context?') && res.request().method() === 'PUT')
      await button('确认采用').click()
      const result = await response
      assert.ok(result.ok(), await result.text())
    }
    await page.reload()
    const restored = await send(review)
    if (mode === '全场') {
      await page.getByRole('heading', { name: /林舟 .*场景1/ }).getByRole('button', { name: '林舟' }).click()
      await page.getByLabel('选择场景2 · 爸爸').check()
      const expand = button('展开成员')
      if (await expand.count()) await expand.click()
      await button('定位场景1 · 林大夫').click()
      const detail = page.getByRole('region', { name: '对象详情' })
      const input = detail.getByRole('textbox', { name: '本场名称' })
      await input.fill('  林叔  ')
      await button('定位场景2 · 爸爸').click()
      await detail.getByRole('heading', { name: /场景2/ }).waitFor({ timeout: 3000 })
      await button('定位场景1 · 林大夫').click()
      assert.equal((await input.inputValue()).trim(), '林叔')
      assert.equal(await detail.getByRole('button', { name: '保存修改' }).count(), 0)
      assert.ok(await button('保存并采用（1）').isEnabled())
      await button('保存选项').click()
      await page.getByRole('menuitem', { name: '仅保存修改' }).click()
      await button('定位场景1 · 林叔').waitFor()
      const saved = await send(review)
      assert.deepEqual(saved.items.map(row => row.adopted), [false, true, false])
      assert.equal(saved.items[0].selected, false)
      await detail.getByRole('textbox', { name: '本场描述' }).fill('白色外套')
      await button('保存并采用（1）').click()
      await button('确认采用').waitFor()
      const applied = await send(review)
      assert.deepEqual(applied.items.map(row => row.adopted), [false, true, true])
      assert.equal(applied.items[1].candidate.description, '白色外套')
      assert.equal(applied.items[0].selected, false)
      await input.fill('临时称呼')
      await button('返回').click()
      const exit = page.getByRole('dialog', { name: '有未保存的修改' })
      await exit.getByRole('button', { name: '放弃修改' }).click()
      await button('全场对象管理').click()
      await detail.getByRole('heading').getByRole('button', { name: '林舟' }).click()
      await page.getByLabel('选择场景0 · 戴眼镜的男人').check()
      if (await expand.count()) await expand.click()
      await button('定位场景1 · 林叔').click()
      await input.fill('林老师')
      await button('返回').click()
      await exit.getByRole('button', { name: '保存修改' }).click()
      await button('全场对象管理').waitFor()
      const afterExit = await send(review)
      assert.equal(afterExit.items[1].candidate.name, '林老师')
      assert.equal(afterExit.items[0].adopted, false)
      assert.equal(afterExit.items[0].selected, true)
    }
    assert.deepEqual(restored.items.map(row => [row.story_id, row.adopted]), mode === '放弃首场'
      ? [[story, true], [story, false]] : [[story, false], [story, true], [story, false]])
  }
} finally { await cleanup() }
