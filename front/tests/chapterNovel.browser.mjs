import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const simple = '林渡追出办公室，穿过走廊。林渡愤怒。'
const identities = [{ name: '林渡', unit: 1, excerpt: '林渡追出办公室', attributes: { kind: 'person' }, reason: '追逐者' }]
const references = [1, 2, 3].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡追出办公室'],
}))
const first = [
  { excerpt: '林渡追出办公室，穿过走廊。', kind: 'action' },
  { excerpt: '林渡愤怒。', kind: 'note' },
]
const long = simple + '这里原是旧车间。又跑了几步。又跑了几步。次日，在同一走廊，林渡说：“别追了。”'
const headed = simple + '\n第5场 走廊\n次日，林渡回到走廊。'
const short = simple + '林渡停下。听说门早已锁住。在我看来，也许只是风太大。'
const wrong = simple + '林渡站住。'
const rain = simple + '林渡停下。窗外细雨。敲门。敲门。窗外细雨。'
const mismatch = rain.slice(0, -5) + '窗外暴雨。'
const collapse = rain + '敲门。'
const plans = {
  [rain]: { parts: [...first, { excerpt: '林渡停下。', kind: 'action' },
    { excerpt: '窗外细雨。', kind: 'description' }, { excerpt: '敲门。', kind: 'action' },
    { excerpt: '敲门。', kind: 'action' }, { excerpt: '窗外细雨。', kind: 'description', equivalent_to: 4 }] },
  [short]: { parts: [...first,
    { excerpt: '林渡停下。', kind: 'action' },
    { excerpt: '听说门早已锁住。', kind: 'note' },
    { excerpt: '在我看来，也许只是风太大。', kind: 'note' },
  ] },
  [wrong]: { parts: [...first, { excerpt: '林渡拍桌。', kind: 'action' }] },
  [long]: { parts: [...first,
    { excerpt: '这里原是旧车间。', kind: 'note' },
    { excerpt: '又跑了几步。', kind: 'action' },
    { excerpt: '又跑了几步。', kind: 'action' },
    { excerpt: '次日，在同一走廊，', kind: 'description', boundary: '时间变化' },
    { excerpt: '林渡说：“别追了。”', kind: 'dialogue', speaker: '林渡', dialogue: '别追了。' },
  ] },
  [headed]: { parts: [...first, { excerpt: '次日，林渡回到走廊。', kind: 'action', boundary: '时间变化' }] },
}
plans[mismatch] = { parts: [...plans[rain].parts.slice(0, -1),
  { excerpt: '窗外暴雨。', kind: 'description', equivalent_to: 4 }] }
plans[collapse] = { parts: [...plans[rain].parts, { excerpt: '敲门。', kind: 'action', equivalent_to: 5 }] }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-novel-', port: 16716, apiPort: 17716,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_NOVEL: JSON.stringify(plans),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const [title, raw] of [['雨景', rain], ['次日', long], ['明示场头', headed], ['一场', short], ['越界', wrong], ['程度变化', mismatch], ['重复动作', collapse]]) {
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
    if ([wrong, mismatch, collapse].includes(raw)) {
      const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
      await button('按原稿生成候选').click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(failed.status, 'failed')
      assert.match(failed.error, raw === wrong ? /遗漏或改写/ : /核对重复描写/)
      assert.deepEqual(await read(), before)
      console.log('rejected', task)
      continue
    }
    const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    assert.equal(result.budget.task.used.requests, 1)
    const candidate = result.script_candidate
    assert.equal(candidate.scenes.length, raw === short || raw === rain ? 1 : 2)
    assert.deepEqual(candidate.scenes[0].items.slice(0, 2).map(i => [i.kind, i.text]),
      [['action', '林渡追出办公室，穿过走廊。'], ['note', '林渡愤怒。']])
    if (raw === rain) {
      const rows = candidate.scenes[0].items.slice(3)
      assert.deepEqual(rows.map(item => item.text), ['窗外细雨。', '敲门。', '敲门。'])
      assert.notEqual(rows[1].id, rows[2].id)
      const origins = candidate.conversion.links.filter(row => row.target === rows[0].id)
      assert.deepEqual(origins.map(row => row.start), [rain.indexOf('窗外'), rain.lastIndexOf('窗外')])
    }
    if (raw === long) {
      assert.deepEqual(candidate.scenes[0].items.slice(2).map(i => i.text), ['这里原是旧车间。', '又跑了几步。', '又跑了几步。'])
      assert.deepEqual(candidate.scenes[1].items.map(i => i.text), ['次日，在同一走廊，', '别追了。'])
      assert.equal(candidate.scenes[1].items[1].attributes.speaker, '林渡')
      const links = candidate.conversion.links.filter(link => link.excerpt === '又跑了几步。')
      assert.deepEqual(links.map(link => link.start), [raw.indexOf('又跑了几步。'), raw.lastIndexOf('又跑了几步。')])
    } else if (raw === short) {
      assert.deepEqual(candidate.scenes[0].items.slice(-2).map(i => [i.kind, i.text]),
        [['note', '听说门早已锁住。'], ['note', '在我看来，也许只是风太大。']])
      const last = candidate.conversion.links.at(-1)
      assert.equal(raw.slice(last.start, last.end), '在我看来，也许只是风太大。')
    } else if (raw === headed) {
      assert.equal(candidate.scenes[1].source_number, '5')
      assert.equal(candidate.scenes[1].heading, '走廊')
    }
    assert.deepEqual(await read(), before)
    const preview = page.getByRole('region', { name: '剧本候选' })
    await preview.getByRole('heading', { name: '第 1 场', exact: true }).waitFor({ timeout: 3000 })
    await button('应用到本机稿').click()
    if (raw === long) {
      await button('查看对白出处').click()
      await button('从原处查看剧本').click()
      await page.getByText('第 2 场 · 对白 · 别追了。', { exact: true }).waitFor()
    }
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    assert.deepEqual((await read()).structured_script.scenes, candidate.scenes)
    if (raw === rain) {
      await open()
      await page.getByRole('button', { name: /核对清单/ }).click()
      await page.getByRole('button', { name: /^原文覆盖/ }).click()
      await page.getByText('同场等价描写合并为一项，保留各处原文。').waitFor()
      assert.equal(await page.getByRole('button', { name: /^已合并.*窗外细雨/ }).count(), 2)
      for (const [n, start] of [rain.indexOf('窗外'), rain.lastIndexOf('窗外')].entries()) {
        await button('查看描述出处').nth(n).click()
        await page.getByText('原文 [' + start + ',' + (start + 5) + ') · 窗外细雨。', { exact: true }).waitFor()
        await button('从原处查看剧本').click()
        await page.getByText('第 1 场 · 描述 · 窗外细雨。', { exact: true }).waitFor()
      }
    }
    console.log(id, candidate.conversion.task_id)
  }
} finally {
  await cleanup()
}
