import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = [
  '镜01', '青年林渡进门，老年林渡招手。林宁也在厅内。林先生在场。',
  '镜01', '他看着他，扶住桌子。他们两人出门。',
  '林渡对林宁转述：“我记得你说过‘我等你’。”',
  '陌生人随后离开。', '场记：工程师就是林渡。',
]
const raw = lines.join('\n')
const candidate = raw + '\n废弃片段：海上大火。'
const classifications = lines.map((excerpt, i) => ({
  excerpt, ...([0, 2].includes(i) ? { category: '剧本结构', marker: '镜号' }
    : i === 6 ? { category: '连续性说明', scope: '工程师', keep: ['故事身份'] }
      : { category: '剧情正文' }),
}))
const identities = ['林渡', '林宁'].map((name, index) => ({
  unit: index ? 2 : 7, excerpt: index ? name : '工程师就是林渡', name,
  attributes: { kind: 'person' }, reason: index ? '在厅内' : '场记明示',
  aliases: [{ unit: 2, excerpt: '林先生', conditions: { place: '厅内' } }],
  roles: index ? [] : ['青年', '老年'].map(stage => ({
    name: stage, scope: stage + '时', reason: '跨时相见', unit: 2, excerpt: stage + '林渡',
  })),
}))
const mentions = [{
  unit: 6, excerpt: '陌生人', kind: '称谓',
  candidates: [{ target: 0, evidence: { unit: 2, excerpt: '青年林渡' }, reason: '同在厅内', uncertainty: '另有人离开' }],
  question: { kind: '漏人', counterevidence: [{ unit: 6, excerpt: '陌生人随后离开' }],
    impact: '离开者未定', suggestion: '核对陌生人' },
}]
const references = [
  ['他', 1, [0], '主体'], ['他', 2, [1], '宾语'], ['扶住桌子', 1, [0], '动作主体'],
  ['他们两人', 1, [0, 1], '指代'], ['我', 1, [0], '说话人', '转述外层'],
  ['你', 1, [1], '听者', '转述外层'], ['我', 2, [1], '说话人', '转述内层'], ['你', 2, [0], '听者', '转述内层'],
].map(([excerpt, occurrence, targets, role, condition]) => ({
  excerpt, occurrence, targets, role, certainty: '已确定', reason: condition || '承接前句',
  evidence: condition ? [{ excerpt: lines[4], occurrence: 1, condition }] : [lines[1]],
  ...(targets.length > 1 ? { scope: '成员' } : {}),
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-journey-', port: 15151, apiPort: 18151,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate } }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) },
})
const page = await device()
page.setDefaultTimeout(15000)
const { send } = storyboardRequests(page)
const button = name => page.getByRole('button', { name, exact: true })
const field = name => page.getByRole('textbox', { name, exact: true })
const url = origin + '/projects/canvas-project?tab=chapters'
const controls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
const create = async idea => {
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  if (idea) await button('确认创建').click()
  return (await (await created).json()).data.id
}
try {
  for (const [index, title] of ['创意取用', '直接输入', '编辑已有'].entries()) {
    await page.goto(url)
    await button(/新建章节/).click()
    await page.getByRole('radio', { name: index ? '已有章节内容' : '从创意开始' }).check()
    await field('章节名称').fill(title)
    if (!index) {
      await field('最初创意').fill('两人相遇')
      await field('章节原文').fill('开头')
      await button('生成候选稿').click()
      assert.equal(await field('候选稿').inputValue(), candidate)
      await button('核对候选稿').click()
      await button('局部取用').click()
      for (const [name, action, end] of [['候选选段', '选用此段', raw.length], ['正文位置', '指定位置', 2]]) {
        await field(name).evaluate((node, n) => { node.focus(); node.setSelectionRange(0, n) }, end)
        await button(action).click()
      }
      await button('预览局部取用').click()
      await button('应用选段').click()
    } else await field('章节原文').fill(raw)
    const open = async () => {
      await page.goto(url)
      await button(new RegExp(title + ' · 编辑章节')).click()
    }
    let id
    if (index === 2) {
      id = await create(false)
      await open()
    }
    assert.equal(await field('章节原文').inputValue(), raw)
    await button('故事理解').click()
    const receipts = []
    const tasks = []
    const analyze = async name => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const response = await receipt
      assert.ok(response.url().endsWith('/' + (id || 'drafts') + '/analysis/tasks'))
      const task = (await response.json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      tasks.push(task)
      receipts.push(result.result)
      assert.equal(result.status, 'succeeded')
    }
    await button('内容分类').click()
    await analyze('仅内容分类')
    await button('故事身份').click()
    await analyze('仅全文身份')
    await button('自动身份 2').waitFor()
    await analyze('逐处指代')
    await button('原文提及 1').click()
    const dialog = page.getByRole('dialog').last()
    await dialog.getByText(/离开者未定/).waitFor()
    await button('陌生人').click()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
      el.value.slice(el.selectionStart, el.selectionEnd) === '陌生人'))
    if (!id) id = await create(!index)
    else {
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
    }
    const read = () => send(studio + '/chapters/' + id)
    const chapter = await read()
    if (index === 2) {
      const list = (await send(api + '/api/v1/film/tasks?target_id=' + id)).items
      for (const task of tasks) {
        const item = list.find(row => row.task_id === task)
        assert.equal(item.project_id, 'canvas-project')
        assert.equal(item.target_id, id)
        assert.equal(item.target_type, 'chapter_analysis')
      }
    } else {
      for (const item of receipts) {
        assert.equal(item.project_id, 'canvas-project')
        assert.equal(item.draft_id, id)
      }
    }
    assert.equal(receipts[0].classifications.length, lines.length)
    assert.deepEqual(receipts[1].identity_reading, chapter.understanding.identity_reading)
    assert.deepEqual(receipts[2].references, chapter.understanding.references)
    assert.equal(chapter.raw_text, raw)
    assert.doesNotMatch(JSON.stringify(chapter), /废弃片段/)
    assert.deepEqual(chapter.source_classifications.map(row => row.excerpt), lines)
    assert.equal(chapter.understanding.source_mentions[0].question.kind, '漏人')
    const calls = (await controls()).analysis_calls
    assert.equal(calls.length, 3 * (index + 1))
    assert.doesNotMatch(JSON.stringify(calls), /废弃片段/)
    const [classification, reading, downstream] = calls.slice(-3).map(value => JSON.parse(value))
    assert.equal(classification.raw_text, raw)
    assert.deepEqual(classification.structure.map(row => row.marker), ['镜01', '镜01'])
    for (const payload of [reading, downstream]) assert.deepEqual(payload.units.map(row => row.text), lines)
    const names = new Map(downstream.identities.map(row => [row.id, row.name]))
    assert.deepEqual([...names.values()], ['林渡', '林宁'])
    assert.equal(chapter.understanding.identity_reading.rounds_used, 0)
    assert.deepEqual(chapter.understanding.references.map(row => [raw.slice(row.start, row.end), row.targets.map(t => names.get(t))]),
      references.map(row => [row.excerpt, row.targets.map(i => identities[i].name)]))
    assert.deepEqual(chapter.understanding.references.slice(0, 4).map(row => [row.start, row.certainty]),
      [36, 39, 41, 46].map(start => [start, '有倾向']))
    assert.deepEqual(chapter.understanding.references.slice(4).map(row => row.certainty), Array(4).fill('已确定'))
    await open()
    await button('故事理解').click()
    if (!index) {
      // 用实际分析得到的两个代词核对批量调整，撤销后再保存独立确认。
      await button('待核对').click()
      for (const text of ['他 · 有倾向·林渡', '他 · 有倾向·林宁']) {
        const row = page.locator('section.chapter-classification').filter({
          has: page.locator('blockquote').filter({ hasText: text }),
        })
        await row.getByText('查看依据与反证').click()
        await row.getByLabel('已核对此处').check()
      }
      await button('排除已选指向').click()
      await button('提交批量调整').click()
      await button('撤销指向调整').click()
    }
    await button('故事身份').click()
    await button('自动身份 2').click()
    await page.getByLabel('搜索姓名或称谓').fill('林先生')
    assert.equal(await dialog.getByRole('article').count(), 2)
    await button('关闭清单').click()
    await button('确认本章').click()
    const select = name => page.getByRole('dialog', { name: '确认本章' }).getByRole('checkbox', { name })
    await select(/身份.*林渡.*章内生效/).check()
    assert.equal(await select(/角色.*青年/).isChecked(), false)
    await select(/角色.*青年/).check()
    await button('确认所选到草稿').click()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    await open()
    const saved = await read()
    assert.deepEqual(saved.understanding.confirmations.map(row => row.kind).sort(), ['identity', 'role'])
    assert.deepEqual(saved.understanding.references, chapter.understanding.references)
    assert.deepEqual(saved.understanding.source_mentions, chapter.understanding.source_mentions)
    assert.equal(saved.raw_text, raw)
    assert.equal((await controls()).analysis_calls.length, calls.length)
    process.stdout.write(`PASS ${title} ${id}\n`)
    if (index === 2) {
      await button('故事理解').click()
      await button('故事身份').click()
      await analyze('逐处指代')
      const after = await read()
      assert.deepEqual(after.understanding.identity_reading, saved.understanding.identity_reading)
      assert.deepEqual(after.understanding.confirmations, saved.understanding.confirmations)
      assert.equal((await controls()).analysis_calls.length, calls.length + 1)
    }
  }
  await send(api + '/api/v1/llm/model-settings', { default_text_model_id: null }, 'PUT')
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('仅标题')
  await button('故事理解').click()
  await page.getByText('请设置默认文本模型', { exact: true }).first().waitFor()
  assert.ok(await button('分析原文').isDisabled())
  assert.equal((await send(studio + '/chapters/' + await create(false))).raw_text, '')
  const final = await controls()
  assert.equal(final.analysis_calls.length, 10)
  assert.equal(final.source_calls.length, 1)
  assert.equal(JSON.parse(final.source_calls[0]).idea, '两人相遇')
} finally {
  await cleanup()
}
