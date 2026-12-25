import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const identities = ['林渡', '阿旧'].map(name => ({
  name, unit: 1, excerpt: name === '林渡' ? '车间里林渡' : '码头上阿旧', attributes: { kind: 'person' }, reason: '原文点名',
}))
const references = identities.flatMap(({ name, excerpt }, index) => [1, 2].map(occurrence => ({
  occurrence, excerpt: name, targets: [index], certainty: '已确定', role: '提及', reason: '同一人', evidence: [excerpt],
})))
const parts = [
  { excerpt: '现实中，车间里林渡伸手。', kind: 'action', layer: '现实' },
  { excerpt: '想起多年前的雪。', kind: 'note' },
  { excerpt: '闪回一瞬，雪花落下。', kind: 'description', layer: '闪回' },
  { excerpt: '梦境里，码头上阿旧死去。', kind: 'action', boundary: '独立情境', layer: '梦境' },
  { excerpt: '海水吞没遗体。', kind: 'description', layer: '梦境' },
  { excerpt: '梦醒，林渡握住钥匙。', kind: 'action', boundary: '独立情境', layer: '现实' },
  { excerpt: '阿旧还活着。', kind: 'description', layer: '现实' },
]
const views = [
  { excerpt: '车间里林渡和码头上阿旧都记得那一天。', kind: 'description' },
  { excerpt: '闪回到十年前。', kind: 'description', layer: '闪回', time: '十年前' },
  { excerpt: '林渡只听到桥断裂的巨响，没看见桥下。', kind: 'sound', layer: '闪回', event: 3, event_excerpt: '桥断裂',
    viewpoint: '林渡', knowledge: '只听到桥断裂的巨响', restriction: '没看见桥下' },
  { excerpt: '阿旧看到同一次塌桥，没听见声音。', kind: 'description', layer: '闪回', event: 3,
    viewpoint: '阿旧', knowledge: '看到同一次塌桥', restriction: '没听见声音', boundary: '独立情境' },
  { excerpt: '回到现实，关上门。', kind: 'action', layer: '现实', boundary: '时间变化' },
]
const source = rows => rows.map(row => row.excerpt).join('')
const memory = views[0].excerpt + '\n第8场 回忆\n' + source(views.slice(1, 3)) + '\n第9场 码头\n' + views[3].excerpt + '\n第10场 当下\n' + views[4].excerpt
const montage = [
  views[0],
  { excerpt: '次日，林渡仍在车间。', kind: 'description', time: '次日', boundary: '时间变化' },
  { excerpt: '蒙太奇，早晨阿旧搬木料。', kind: 'action', time: '早晨', layer: '蒙太奇' },
  { excerpt: '傍晚钉上门板。', kind: 'action', time: '傍晚', layer: '蒙太奇' },
  ...['闪前', '想象', '假设', '推演', '转述', '未明'].map(layer => ({ excerpt: '门开的画面是' + layer + '。', kind: 'note', layer })),
]
const invalid = [...views, { excerpt: '又过了一夜。', kind: 'description', event: 2 }]
const wrong = source(invalid)
const plans = { [wrong]: { parts: invalid }, [source(montage)]: { parts: montage }, [memory]: { parts: views }, [source(parts)]: { parts } }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-narrative-', port: 16718, apiPort: 17718,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_NOVEL: JSON.stringify(plans),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const [title, raw] of [['回忆', memory], ['错误事件', wrong], ['蒙太奇', source(montage)], ['往返', source(parts)]]) {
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
    if (raw === wrong) {
      const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
      await button('按原稿生成候选').click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(failed.status, 'failed')
      assert.match(failed.error, /共同事件的首次呈现位置/)
      assert.deepEqual(await read(), before)
      console.log('rejected', task)
      continue
    }
    const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    const candidate = result.script_candidate
    assert.deepEqual(await read(), before)
    await button('应用到本机稿').click()
    if (raw === memory) {
      assert.deepEqual(candidate.scenes.map(s => [s.source_number, s.items.length]), [['', 1], ['8', 2], ['9', 1], ['10', 1]])
      assert.deepEqual(candidate.scenes.flatMap(s => s.items.filter(i => i.attributes.event)).map(i => i.attributes), [
        { layer: '闪回', event: '桥断裂', viewpoint: '林渡', knowledge: '只听到桥断裂的巨响', restriction: '没看见桥下' },
        { layer: '闪回', event: '桥断裂', viewpoint: '阿旧', knowledge: '看到同一次塌桥', restriction: '没听见声音' },
      ])
      await button('查看共同事件出处').last().click()
      await button('从原处查看剧本').click()
      await page.getByText('同一事件 · 2 次呈现', { exact: true }).waitFor({ timeout: 3000 })
      for (const n of [2, 3]) await page.getByText(`第 ${n} 场 · 共同事件 · 桥断裂`, { exact: true }).waitFor({ timeout: 3000 })
    } else if (raw === source(montage)) {
      assert.equal(candidate.scenes.length, 2)
      const items = candidate.scenes[1].items
      assert.deepEqual(items.slice(0, 3).map(i => i.attributes.time), ['次日', '早晨', '傍晚'])
      assert.deepEqual(items.slice(1).map(i => i.attributes.layer), ['蒙太奇', '蒙太奇', '闪前', '想象', '假设', '推演', '转述', '未明'])
    } else {
      assert.deepEqual(candidate.scenes.map(scene => scene.items.map(i => [i.kind, i.attributes.layer, i.text])), [
        [['action', '现实', '现实中，车间里林渡伸手。'], ['note', undefined, '想起多年前的雪。'], ['description', '闪回', '闪回一瞬，雪花落下。']],
        [['action', '梦境', '梦境里，码头上阿旧死去。'], ['description', '梦境', '海水吞没遗体。']],
        [['action', '现实', '梦醒，林渡握住钥匙。'], ['description', '现实', '阿旧还活着。']],
      ])
      await button('阅读剧本').click()
      assert.equal(await page.getByText('局部叙事形式 · 梦境', { exact: true }).count(), 2)
    }
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    assert.deepEqual((await read()).structured_script.scenes, candidate.scenes)
    console.log(id, candidate.conversion.task_id)
  }
} finally {
  await cleanup()
}
