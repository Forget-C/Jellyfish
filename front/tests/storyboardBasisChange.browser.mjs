import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-basis-change-', port: 5533, apiPort: 9533, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/basis-change/storyboard-drafts/' + id
  const query = '?project_id=' + project
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const names = ['怪手', '异怪']
  const texts = ['甲组。怪手抓住终端。', '乙组。异怪离开。']
  const sources = Object.fromEntries(names.map((name, i) => [
    texts[i], [{ kind: 'character', name, excerpt: texts[i].slice(3), description: name }],
  ]))
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'empty' })
  const raw = texts.join('')
  const source_version = createHash('sha256').update(raw).digest('hex')
  const base = { id: 'hand', policy_version: 2, source_version, start: 3, end: 5, excerpt: '怪手', text: '怪手属于异怪' }
  await send(studio + '/chapters', { id: 'basis-change', project_id: project, title: '交接', index: 0, raw_text: raw, source_explanations: [base] })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcde'[i], title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（2 场）').click()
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
  const update = async notes => {
    await send(studio + '/chapters/basis-change', { source_explanations: notes }, 'PATCH')
    await page.reload()
    await button('原文解释有更新').click()
  }
  const tone = { ...base, id: 'light', text: '本场冷色调' }
  await update([base, tone])
  await button('同步原文解释').click()
  await button('原文解释有更新').waitFor({ state: 'hidden' })
  assert.ok(!(await overview()).items.some(item => item.basis_changed))
  await update([{ ...base, text: '怪手是独立生物' }, tone])
  await button('继续沿用').click()
  assert.deepEqual((await overview()).items, original.items)
  await button('原文解释有更新').click()
  await button('同步原文解释').click()
  await button('原文解释有更新').waitFor({ state: 'hidden' })
  await page.reload()
  await button('全场对象管理').click()
  await button('归属依据有变化').waitFor({ timeout: 4000 })
  assert.deepEqual((await overview()).items.filter(row => row.basis_changed).map(row => row.candidate.name), ['怪手'])
  assert.equal((await calls()).organization_calls.length, 1)
  await button('归属依据有变化').click()
  const modal = page.getByRole('dialog', { name: '重新整理' })
  await modal.getByText(/地点0.*怪手/).waitFor()
  await button('开始整理').click()
  await until(async () => (await calls()).organization_calls.length === 2)
  await until(async () => !(await overview()).items.some(row => row.basis_changed))
  const after = await calls()
  assert.equal(after.note_objects.length, 2)
  assert.equal(after.group_designs?.length ?? 0, 0)
  assert.match(JSON.stringify(after.organization_calls[1]), /怪手是独立生物/)
  assert.doesNotMatch(JSON.stringify(after.organization_calls[1]), /冷色调|怪手属于异怪/)
} finally {
  await cleanup()
}
