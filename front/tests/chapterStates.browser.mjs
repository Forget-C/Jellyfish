import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const facts = [
  ['清晨', '林渡', '戴着眼镜', '佩戴眼镜', 'observed'],
  ['上午', '林渡', '摘下眼镜', '佩戴眼镜', 'ended'],
  ['中午', '林渡', '没有戴眼镜', '佩戴眼镜', 'denied'],
  ['午后', '林渡', '戴上眼镜', '佩戴眼镜', 'started'],
  ['傍晚', '林渡', '仍戴着眼镜', '佩戴眼镜', 'continued'],
  ['八点', '显示屏', '正常', '正常', 'observed'],
  ['九点', '显示屏', '变成花屏', '花屏', 'changed'],
  ['十点', '显示屏', '变成黑屏', '黑屏', 'changed'],
  ['十一点', '显示屏', '破碎', '破碎', 'changed'],
  ['正午', '显示屏', '修好后不再破碎', '破碎', 'ended'],
  ['夜里', '林渡', '左手拿钥匙', '左手拿钥匙', 'observed'],
  ['随后', '林渡', '右手开门', '右手开门', 'observed'],
]
const opening = '江涛佩戴墨镜，手持手杖，手杖位于车厢。'
const relations = [
  ['wears', 2, 3, '江涛佩戴墨镜'], ['holds', 2, 4, '江涛佩戴墨镜，手持手杖'],
  ['located', 4, 5, '手杖位于车厢'], ['owns', 2, 3, '墨镜归江涛所有'],
].map(([code, source, target, excerpt]) => ({ code, source, target, excerpt, scope: '开场',
  start: (opening + '墨镜归江涛所有。').indexOf(excerpt) }))
const raw = opening + '墨镜归江涛所有。林渡出场。显示屏亮起。' + facts.map(([time, name, action]) => time + name + action + '。').join('天色变了。')
const identities = ['林渡', '显示屏'].map((name, i) => ({
  unit: 1, name, excerpt: ['林渡出场', '显示屏亮起'][i], reason: '直接出现', attributes: { kind: i ? 'object' : 'person' },
}))
for (const [name, kind] of [['江涛', 'person'], ['墨镜', 'object'], ['手杖', 'object'], ['车厢', 'place']]) {
  identities.push({ unit: 1, name, excerpt: ({ 江涛: '江涛佩戴', 墨镜: '佩戴墨镜', 手杖: '手持手杖' })[name] ?? name, reason: '直接出现', attributes: { kind } })
}
const references = identities.flatMap(({ name, excerpt }, i) =>
  Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
    excerpt: name, occurrence: n + 1, role: '提及', targets: [i], certainty: '已确定',
    reason: '原称谓重现', evidence: [excerpt],
  })).slice(1))
const events = facts.map(([story_time, name, action, value, change]) => {
  const excerpt = story_time + name + action
  const start = raw.indexOf(excerpt)
  return { story_time, excerpt, start, action, layer: '现实', nature: '实际发生', audience: '可见',
    participants: [{ identity_id: identities.findIndex(item => item.name === name), role: '主体',
      excerpt: name, start: start + story_time.length,
      states: [{ value, change, excerpt: action, start: start + story_time.length + name.length }] }] }
})
const partial = structuredClone(events)
partial.find(e => e.action.includes('不再')).participants[0].states = []
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-states-', port: 15318, apiPort: 18318,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events: partial }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events, relations }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('状态变化')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  const open = async () => {
    await page.goto(url)
    await button(/状态变化 · 编辑章节/).click()
    await button('故事理解').click()
  }
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const task = (await (await receipt).json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', result.error)
    return result.result
  }
  await open()
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await button('自动身份 6').waitFor()
  await analyze('逐处指代')
  const missing = await analyze('分析剧情事实')
  assert.equal(missing.goal.complete, false)
  assert.ok(missing.stages[0].questions.some(q => q.start === raw.indexOf('不再破碎') && q.need === '状态结束'))
  const { events: rows, stages } = await analyze('分析剧情事实')
  assert.ok(!stages[0].questions.some(q => q.need === '状态结束'))
  assert.deepEqual(rows.map(row => {
    const person = row.participants[0]
    const [state] = person.states
    return [row.story_time, person.name, raw.slice(state.start, state.end), state.value, state.change]
  }), facts)
  await button('剧情事实').click()
  await button('林渡 · 结束 · 佩戴眼镜 · 摘下眼镜').waitFor()
  assert.equal(await page.getByText('结束前曾成立，起点未定').count(), 2)
  await page.getByText('仅按各处依据读取，未提及的时段及共同有效期不确定').waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await send(chapter)).understanding.events, rows)
  await open()
  await button('剧情事实').click()
  const group = page.getByRole('region', { name: '对象关系' })
  assert.deepEqual((await send(chapter)).understanding.relations.map(r => r.code), ['wears', 'holds', 'located', 'owns'])
  await group.getByRole('checkbox', { name: '仅看特征依据' }).check()
  await group.getByText('江涛 · 佩戴 · 墨镜').waitFor()
  await group.getByText('江涛 · 持有 · 手杖').waitFor()
  assert.equal(await group.getByText('江涛 · 拥有 · 墨镜').count(), 0)
  await group.getByRole('button', { name: '手杖', exact: true }).click()
  await group.getByText('手杖 · 位于 · 车厢').waitFor()
  const filter = page.getByRole('combobox', { name: '按参与者查看行动' })
  await filter.click()
  await page.locator('.ant-select-item-option-content').filter({ hasText: '林渡' }).click()
  assert.equal(await button(/^林渡 ·/).count(), 7)
  assert.equal(await button(/^显示屏 ·/).count(), 0)
  const rawBox = page.getByRole('textbox', { name: '章节原文', exact: true })
  const selection = () => rawBox.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))
  await button('观察间隔 · 夜里 至 随后').click()
  assert.equal(await selection(), '。天色变了。随后林渡')
  await button('返回判断').click()
  for (const detail of ['左手拿钥匙', '右手开门']) {
    await button('林渡 · 观察 · ' + detail + ' · ' + detail).click()
    assert.equal(await selection(), detail)
    await button('返回判断').click()
  }
  await button('林渡 · 结束 · 佩戴眼镜 · 摘下眼镜').click()
  assert.equal(await rawBox.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '摘下眼镜')
  await rawBox.evaluate((el, start) => {
    el.focus()
    el.setSelectionRange(start, start + 1)
  }, raw.indexOf('天色变了'))
  await page.getByText('暂无对应行动').waitFor()
  for (const [time, state] of [['八点', '正常'], ['九点', '花屏'], ['十点', '黑屏'], ['十一点', '破碎']]) {
    await rawBox.evaluate((el, start) => {
      el.focus()
      el.setSelectionRange(start, start + 1)
    }, raw.indexOf(time))
    await page.getByText('所选原文的行动').waitFor()
    await button(new RegExp('显示屏 · .+ · ' + state + ' ·')).waitFor()
    assert.equal(await button(/^显示屏 ·/).count(), 1)
  }
  await rawBox.evaluate((el, start) => {
    el.focus()
    el.setSelectionRange(start, start + 1)
  }, raw.indexOf('正午'))
  await button('显示屏 · 结束 · 破碎 · 修好后不再破碎').click()
  assert.equal(await selection(), '修好后不再破碎')
  await send(chapter, { raw_text: '序。' + raw }, 'PATCH')
  const { events: shifted, relations: links } = (await send(chapter)).understanding
  assert.deepEqual(links.map(row => row.start), relations.map(row => row.start + 2))
  assert.ok(shifted.every(row => !row.features && row.participants.every(p => !p.features)))
  assert.equal(shifted[1].participants[0].states[0].start, raw.indexOf('摘下眼镜') + 2)
} finally {
  await cleanup()
}
