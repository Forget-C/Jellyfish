import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const usage = []
const output = process.env.JELLYFISH_BROWSER_OUTPUT

async function verify(certainty, repair = false, pronounOnly = false) {
  // 每种指代判断都会启动新的 Worker 和数据库，不能重复初始化同一份测试库。
  if (output) process.env.JELLYFISH_BROWSER_OUTPUT = join(output, repair ? 'repair' : pronounOnly ? 'pronoun-' + certainty : certainty ?? 'missing')
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'jellyfish-org-preview-', port: 5821, apiPort: 9821, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_MEASURE_TEXT: '1' },
  })
  try {
    const page = await device()
    const project = 'canvas-project'
    const id = crypto.randomUUID()
    const path = studio + '/chapters/org-preview/storyboard-drafts/' + id
    const query = '?project_id=' + project
    const { send } = storyboardRequests(page)
    const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
    const names = Array(5).fill('工程师')
    const sources = Object.fromEntries(names.map((name, index) => {
      const excerpt = ['工程师被扣住左腕。', '林渡从背后拉住左腕被扣的工程师。', '异怪举起椅子，前景的工程师抬头，', '椅子落向工程师，身后的林渡没能拉住他。', '工程师仍护着左腕。'][index]
      if (index === 2 && pronounOnly) return ['他撑地的手一滑。', [
        { kind: 'character', name, excerpt: '他撑地的手一滑', description: '车间工作人员' },
      ]]
      return ['甲组。' + index + excerpt + (index === 2 ? '他撑地的手一滑。' : ''), [{ kind: 'character', name, excerpt, description: '车间工作人员' }]]
    }))
    const texts = Object.keys(sources)
    const controls = data => page.request.post(api + '/test/runtime-controls', { data })
    await controls({ organization_sources: sources, report_mode: repair ? 'bridge-fix' : 'bridge' })
    const raw = texts.join('')
    await send(studio + '/chapters', { id: 'org-preview', project_id: project, title: '交接', index: 0, raw_text: raw })
    const scenes = texts.map((text, i) => {
      const start = raw.indexOf(text)
      return { id: 'abcde'[i], title: '地点' + i, span: { start, end: start + text.length } }
    })
    if (certainty) {
      const start = raw.indexOf('工程师', raw.indexOf(texts[pronounOnly ? 1 : 2]))
      const pronoun = raw.indexOf('他撑地')
      const evidence = { start, end: start + 3, excerpt: '工程师' }
      await send(studio + '/chapters/org-preview' + query, { source_identities: [
        { id: 'engineer', name: '工程师', source: 'manual', mentioned_only: false, ...evidence,
          references: [{ start: pronoun, end: pronoun + 1, excerpt: '他', evidence: [evidence], certainty,
            ...(certainty === '多候选' ? { targets: ['engineer', 'lin'] } : {}) }] },
        ...(certainty === '多候选' ? [{ id: 'lin', name: '林渡', source: 'manual', mentioned_only: false,
          start: raw.indexOf('林渡'), end: raw.indexOf('林渡') + 2, excerpt: '林渡' }] : []),
      ] }, 'PATCH')
    }
    await send(path + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
    assert.equal((await calls()).model_invocations || 0, 0)
    await button('批量提取对象').click()
    await button('提取所选（5 场）').click()
    const until = async check => {
      for (let i = 0; i < 100; i++) {
        if (await check()) return
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      assert.fail('后台整理未到预期阶段')
    }
    await until(async () => (await calls()).organization_calls?.length === 1)
    const overview = () => send(path + '/cross-scene-objects' + query)
    await until(async () => (await overview()).report)
    const original = await overview()

    const keys = original.items.map(item => item.candidate.id)
    const { report } = original
    if (certainty === '多候选') {
      assert.ok(report.links.slice(1, 3).every(link => !link.effective && link.missing.includes(keys[2])))
      return
    }
    if (certainty !== '已确定') {
      const { repairs, organization_evidence } = await calls()
      assert.equal(repairs.length, 1)
      assert.equal(organization_evidence[0].context.text, texts[2])
      assert.equal(report.corrections[0].accepted, repair)
      assert.equal(report.corrections[0].rejected[0].left_quote, '他撑地的手一滑')
    }
    const receipt = await calls()
    usage.push({ certainty: certainty ?? 'missing', repair, requests: receipt.model_invocations,
      sizes: receipt.text_sizes, rejected: report.corrections[0]?.rejected.length ?? 0,
      effective: report.links.filter(link => link.effective).length,
      groups: new Set(report.preview.map(entry => entry.story)).size })
    if (repair) {
      const [feedback] = receipt.repairs
      assert.deepEqual(feedback.valid_links, report.links.filter((_, index) => index !== 2))
      assert.equal(feedback.rejected_links[0].reason, 'invalid_evidence')
      assert.equal(report.links[2].right_quote, '椅子落向工程师')
      assert.deepEqual(report.entries.map(entry => entry.story), Array(5).fill(keys[0]))
      assert.equal(report.links[2].left_quote, '异怪举起椅子，前景的工程师抬头')
      assert.equal(report.links.filter(link => link.effective).length, 4)
      await page.reload()
      await button('全场对象管理').click()
      await button('最近整理报告').click()
      const region = page.getByRole('region', { name: '最近整理报告' })
      await region.waitFor()
      const summary = await region.innerText()
      assert.match(summary, /首判.*他撑地的手一滑/)
      assert.match(summary, /业务反馈.*地点2/)
      assert.match(summary, /修正.*前景的工程师抬头/)
      assert.match(summary, /最终生效/)
      assert.match(summary, /人工处理/)
      return
    }
    if (certainty === '已确定') {
      if (pronounOnly) assert.equal(new Set(report.preview.map(entry => entry.story)).size, 1)
      else assert.deepEqual(report.preview.map(entry => entry.story), Array(5).fill(keys[0]))
      assert.ok(report.links[2].effective)
      return
    }
    assert.deepEqual(report.preview.map(entry => entry.story), [...Array(3).fill(keys[0]), keys[3], keys[3]])
    assert.deepEqual(report.links.map(link => link.effective), [true, true, false, true])
    const broken = report.links[2]
    const [feedback] = (await calls()).repairs ?? []
    assert.deepEqual(feedback?.rejected_links, [broken])
    assert.deepEqual(feedback.valid_links, report.links.filter(link => link.effective))
    assert.deepEqual([broken.left, broken.right, broken.left_quote], [keys[2], keys[3], '他撑地的手一滑'])
    assert.deepEqual(broken.missing, [keys[2]])
    assert.equal(broken.reason, 'invalid_evidence')
    assert.equal(broken.evidence, '举椅到落椅，工程师在林渡前方')
    assert.equal(broken.right_quote, '椅子落向工程师')
    await page.reload()
    await button('全场对象管理').click()
    await button('最近整理报告').click()
    const region = page.getByRole('region', { name: '最近整理报告' })
    if (certainty) await page.setViewportSize({ width: 390, height: 844 })
    await region.getByText(/未生效.*地点2.*他撑地的手一滑.*地点3/).waitFor()
    await region.getByText(/仅补查以下对象.*工程师.*地点2/).waitFor()
    assert.ok(await region.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  } finally {
    await cleanup()
  }
}

await verify('多候选', false, true)
await verify(undefined, true)
await verify('已确定')
await verify('已确定', false, true)
await verify('有倾向')
await verify()
if (output) writeFileSync(join(output, 'engineer.json'), JSON.stringify(usage, null, 2))
