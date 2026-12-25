import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const shot = '镜 01，近景，必须跟拍，至少 40 秒'
const prose = '风从内室卷到院外。'
const table = '◆门外\n番~内容~长度\nB01~树倒下~3秒\nB02~雨停了~2秒'
const mixed = ['场1 黑场。', shot, '  动作：林渡打开门', prose, '动作：钟停了', '镜 02', '场记：保持门开着。',
  '拍摄要求：场1至场2一镜到底', '场2 庭院', '动作：铁门合上', table].join('\n')
const broken = mixed.replace('B02', '缺~列\nB02')
const plan = raw => ({
  parts: [{ excerpt: prose, kind: 'action', boundary: '主要地点变化' }],
  tables: [{ start: raw.indexOf('◆'), end: raw.length, title: '◆', note: '※', indent: 2, separator: '~',
    columns: { 番: 'shot_number', 内容: 'action', 长度: 'duration' } }],
})
const header = ['场1 黑场。', shot, '  动作：林渡打开门'].join('\n') + '\n'
const actions = Array.from({ length: 20 }, (_, i) => ({ excerpt: '风穿过第' + (i + 1) + '道门。', kind: 'action' }))
const join = (parts, sep) => parts.map(p => p.excerpt).join(sep)
const continuous = header + join(actions, '')
const divided = header + join(actions, '\n')
let expected
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-mixed-', port: 16720, apiPort: 17720,
  env: { JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [{ name: '林渡', unit: 3, excerpt: '林渡打开门', attributes: { kind: 'person' }, reason: '开门的人' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify([{ occurrence: 1, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '开门者', evidence: ['林渡打开门'] }]),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [mixed]: plan(mixed), [broken]: plan(broken),
      [continuous]: { parts: actions },
      [header + join(actions.slice(0, 16), '\n')]: { parts: actions.slice(0, 16) },
      [join(actions.slice(16), '\n')]: { parts: actions.slice(16).map(p => ({ ...p, boundary: '主要地点变化' })) },
    }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const [title, raw] of [['连续', continuous], ['分批', divided], ['混排', mixed], ['少列', broken]]) {
    const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw })
    const read = () => send(studio + '/chapters/' + id)
    await button('剧本').click()
    await button('生成剧本').click()
    await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
    await analyzeChapter(page, { id, api, send }, '授权补查指代')
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.ok((await saving).ok())
    await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    const before = await read()
    await open()
    if (await button('生成剧本').count() === 0) await button('剧本').click()
    await button('生成剧本').click()
    await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
    const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    const candidate = result.script_candidate
    assert.equal(result.budget.task.used.requests, raw === divided ? 2 : 1)
    if (raw === continuous || raw === divided) {
      assert.equal(candidate.scenes.length, 1)
      const expression = candidate.scenes[0].items.map(i => [i.kind, i.text, i.attributes])
      assert.deepEqual(expression.map(i => i[1]), [shot, '林渡打开门', ...actions.map(a => a.excerpt)])
      if (raw === continuous) expected = expression
      else assert.deepEqual(expression, expected)
      for (const link of candidate.conversion.links) assert.equal(raw.slice(link.start, link.end), link.excerpt)
      if (raw === divided) {
        await page.getByRole('button', { name: /核对清单/ }).click()
        const list = page.getByRole('region', { name: '剧本核对清单' })
        await list.getByRole('button', { name: /^表达顺序/ }).click()
        await list.getByText('风穿过第20道门。', { exact: true }).click()
        await list.getByRole('button', { name: '定位剧本内容' }).click()
        assert.ok(await page.evaluate(() => document.activeElement.textContent.includes('风穿过第20道门。')))
        await button('返回核对位置').click()
        assert.ok(await list.getByRole('button', { name: '定位剧本内容' }).evaluate(el => el === document.activeElement))
      }
      console.log(title, id, candidate.conversion.task_id)
      await button('返回原文核对').click()
      continue
    }
    assert.deepEqual(await read(), before)
    assert.deepEqual(candidate.scenes.map(s => s.heading), ['黑场。', '庭院', '门外'])
    const [first, second, third] = candidate.scenes
    assert.deepEqual(first.items.map(i => i.text), [shot, '林渡打开门', prose, '钟停了', '镜 02', '场记：保持门开着。', '拍摄要求：场1至场2一镜到底'])
    assert.deepEqual(first.items[0].attributes, { shot_number: '01', camera: '近景', movement: '必须跟拍', duration: '至少 40 秒' })
    assert.equal(first.items[1].attributes.shot_number, '01')
    assert.equal(first.items[3].attributes.shot_number, undefined)
    assert.equal(first.items.at(-1).attributes.requirement, '场1至场2一镜到底')
    assert.equal(second.items[0].text, '铁门合上')
    assert.deepEqual(third.items.map(i => [i.attributes.shot_number, i.text, i.attributes.duration]),
      [['B01', '树倒下', '3秒'], ['B02', '雨停了', '2秒']])
    for (const link of candidate.conversion.links) assert.equal(raw.slice(link.start, link.end), link.excerpt)
    await button('查看原稿时长出处').first().click()
    if (raw === broken) {
      assert.deepEqual(result.script_waits.map(w => w.excerpt), ['缺~列'])
      await page.getByText('缺~列', { exact: true }).waitFor()
      await page.getByRole('button', { name: /核对清单/ }).click()
      const list = page.getByRole('region', { name: '剧本核对清单' })
      await list.getByRole('button', { name: /^原文覆盖/ }).click()
      await list.getByRole('button', { name: /处理失败.*缺~列/ }).click({ timeout: 2500 })
      await list.getByText('缺~列', { exact: true }).last().waitFor()
      await list.getByRole('button', { name: '定位待处理项' }).click()
      assert.ok(await page.evaluate(() => document.activeElement.textContent.includes('原稿格式待核对')))
      await button('返回核对位置').click()
      const denied = await page.request.patch(studio + '/chapters/' + id, { data: {
        expected_basis_version: before.basis_version, structured_script: candidate,
      } })
      assert.equal(denied.status(), 409)
      assert.match(await denied.text(), /原稿格式/)
      assert.deepEqual(await read(), before)
    } else {
      await button('应用到本机稿').click()
      await button('保存').click()
      await page.getByText('当前正式剧本', { exact: true }).waitFor()
      assert.deepEqual((await read()).structured_script.scenes, candidate.scenes)
    }
    console.log(title, id, candidate.conversion.task_id)
  }
} finally {
  await cleanup()
}
