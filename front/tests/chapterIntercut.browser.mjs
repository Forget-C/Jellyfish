import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const identities = ['林渡', '阿旧'].map(name => ({
  name, unit: 1, excerpt: name === '林渡' ? '车间里林渡' : '码头上阿旧', attributes: { kind: 'person' }, reason: '原文点名',
}))
const references = identities.flatMap(({ name, excerpt }, index) => [1, 2].map(occurrence => ({
  occurrence, excerpt: name, targets: [index], certainty: '已确定', role: '提及', reason: '同一人', evidence: [excerpt],
})))
const home = { location: '车间', time: '深夜' }
const away = { location: '码头', time: '深夜' }
const call = [
  { excerpt: '深夜，车间里林渡拨通电话。', kind: 'action', ...home },
  { excerpt: '码头上阿旧接起电话。', kind: 'action', ...away },
  { excerpt: '林渡说：“别动。”', kind: 'dialogue', speaker: '林渡', dialogue: '别动。', ...home },
  { excerpt: '停顿。', kind: 'description', ...home },
  { excerpt: '门外传来敲门声。', kind: 'sound', ...home },
  { excerpt: '阿旧问：“谁来了？”', kind: 'dialogue', speaker: '阿旧', dialogue: '谁来了？', ...away },
]
const source = parts => parts.map(part => part.excerpt).join('')
const intercut = [
  { excerpt: '深夜，车间里林渡拆开门锁。', kind: 'action', storyline: '拆开门锁', ...home },
  { excerpt: '码头上阿旧抛下船锚。', kind: 'action', storyline: '抛下船锚', ...away },
  { excerpt: '林渡推门进去。', kind: 'action', storyline: '拆开门锁', ...home },
  { excerpt: '阿旧系紧锚绳。', kind: 'action', storyline: '抛下船锚', ...away },
]
const invalid = [...call, { excerpt: '电话断了。', kind: 'sound', location: '机场' }]
const plans = { [source(invalid)]: { parts: invalid }, [source(intercut)]: { parts: intercut }, [source(call)]: { parts: call } }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-intercut-', port: 16717, apiPort: 17717,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_NOVEL: JSON.stringify(plans),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const raw of Object.keys(plans)) {
    const title = raw === source(invalid) ? '错误地点' : raw === source(call) ? '异地通话' : '独立剧情线'
    const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw })
    const read = () => send(studio + '/chapters/' + id)
    await button('剧本').click()
    await button('生成剧本').click()
    for (const label of ['授权补查全文身份', '授权补查指代']) {
      await analyzeChapter(page, { id, api, send }, label)
    }
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.ok((await saving).ok())
    await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    const before = await read()
    await open()
    if (await button('生成剧本').count() === 0) await button('剧本').click()
    await button('生成剧本').click()
    await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
    if (raw === source(invalid)) {
      const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
      await button('按原稿生成候选').click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(failed.status, 'failed')
      assert.match(failed.error, /局部时空或剧情线出处：机场/)
      assert.deepEqual(await read(), before)
      console.log('rejected', task)
      continue
    }
    const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    const candidate = result.script_candidate
    assert.deepEqual(await read(), before)
    await button('应用到本机稿').click()
    if (raw === source(intercut)) {
      assert.deepEqual(candidate.scenes.map(scene => scene.items.map(item => item.text)), [
        ['深夜，车间里林渡拆开门锁。'], ['码头上阿旧抛下船锚。'], ['林渡推门进去。'], ['阿旧系紧锚绳。'],
      ])
      await button('查看剧情线出处').nth(2).click()
      await button('从原处查看剧本').click()
      for (const order of [1, 3]) {
        await page.getByText(`第 ${order} 场 · 剧情线 · 拆开门锁`, { exact: true }).waitFor({ timeout: 3000 })
      }
      await button('查看剧情线出处').nth(1).click()
      await button('从原处查看剧本').click()
      for (const order of [2, 4]) {
        await page.getByText(`第 ${order} 场 · 剧情线 · 抛下船锚`, { exact: true }).waitFor({ timeout: 3000 })
      }
    } else {
      assert.equal(candidate.scenes.length, 1)
      const { items, participants } = candidate.scenes[0]
      assert.deepEqual(items.map(i => [i.kind, i.text, i.attributes.location, i.attributes.time]), [
        ['action', '深夜，车间里林渡拨通电话。', '车间', '深夜'], ['action', '码头上阿旧接起电话。', '码头', '深夜'],
        ['dialogue', '别动。', '车间', '深夜'], ['description', '停顿。', '车间', '深夜'],
        ['sound', '门外传来敲门声。', '车间', '深夜'], ['dialogue', '谁来了？', '码头', '深夜'],
      ])
      for (const [i, name] of [[2, '林渡'], [5, '阿旧']]) {
        const person = participants.find(p => p.name === name)
        assert.deepEqual(items[i].participation[person.id].roles, ['speaker'])
      }
      await button('查看局部地点出处').last().click()
      await button('从原处查看剧本').click()
      assert.equal(await page.getByText('第 1 场 · 局部地点 · 码头', { exact: true }).count(), 2)
    }
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    assert.deepEqual((await read()).structured_script.scenes, candidate.scenes)
    console.log(id, candidate.conversion.task_id)
  }
} finally {
  await cleanup()
}
