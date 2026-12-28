import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const text = '林渡抬手。镜中人独自回头。门外传来呼喊。'
const identities = [{ unit: 1, excerpt: '林渡', name: '林渡', attributes: { kind: 'person' }, reason: '唯一人物' }]
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's05b-participation-', port: 39465, apiPort: 39466, env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(text)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 1').waitFor({ timeout: 12000 })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin] = saved.understanding.identity_reading.identities
  const path = studio + '/chapters/' + chapter.id
  const participants = [
    ['lin', '林渡', 'actor'], ['double', '镜中人', 'actor'], ['voice', '报幕者', 'speaker'], ['absent', '远客', 'guest'],
  ].map(([id, name, object_id]) => ({ id, name, ...(object_id === 'actor' ? { identity_id: lin.id } : { object_id }) }))
  const item = (id, text, participation, attributes) => ({
    id, text, kind: attributes ? 'dialogue' : 'action', participant_ids: Object.keys(participation), participation, attributes,
  })
  const script = {
    objects: Object.entries({ speaker: '报幕者', guest: '远客', photo: '旧照片', screen: '银幕' })
      .map(([id, name]) => ({ id, name, origin: 'manual' })),
    scenes: [{ id: 'hall', participants, items: [
      item('sync', '抬手，倒影同步', { lin: { modes: ['present', 'reflection'] } }),
      item('turn', '镜中人独自回头', { double: { modes: ['present'] } }),
      item('still', '合影中还有陌生人', { lin: { modes: ['media'], medium_id: 'photo' } }),
      item('film', '投影录像中挥手', { lin: { modes: ['media', 'present'], medium_id: 'screen' } }),
      item('memory', '回忆里转身', { lin: { modes: ['memory'] } }),
      item('call', '有人来了', { voice: { modes: ['voice'], roles: ['speaker'] }, absent: { modes: ['mentioned'] } },
        { delivery: '画外音', performance: '低声急促' }),
      item('phone', '请稍候', { lin: { modes: ['voice', 'media'], roles: ['speaker'], medium_id: 'screen' } },
        { delivery: '广播' }),
    ] }, { id: 'empty', items: [item('rain', '雨落空庭', {})] }],
  }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  const confirmed = await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  assert.equal(confirmed.structured_script.identity_basis.status, 'confirmed')
  const before = await send(controls)
  const objects = page.getByRole('region', { name: '制作对象', exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id)
  await button('新建拍摄方案').click()
  const voice = button('安排第 1 场 · 6 · #3 报幕者')
  await voice.waitFor({ timeout: 8000 })
  const verify = async () => {
    const text = await objects.innerText()
    assert.match(text, /报幕者.*说话人.*仅出声.*画外音.*低声急促.*有人来了/)
    assert.doesNotMatch(text, /远客|缺图|形象待定/)
    assert.equal(await button('报幕者 · 新建形象').count(), 0)
    await objects.getByLabel('按剧本场次筛选').selectOption('empty')
    assert.match(await objects.innerText(), /没有匹配的制作对象/)
    await objects.getByLabel('按剧本场次筛选').selectOption('')
  }
  await verify()
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  const save = async (label = '保存参与安排') => {
    const receipt = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button(label).click()
    const response = await receipt
    const detail = await send(response.url())
    assert.deepEqual((await response.json()).data, detail)
    console.log(chapter.id, detail.id, detail.revision)
    await button(label).waitFor({ state: 'hidden' })
    return detail
  }
  await voice.click()
  assert.equal(await objects.getByLabel('本次形象').count(), 0)
  await objects.getByLabel('本次状态').fill('隔门喊话')
  await save()
  await button('安排第 1 场 · 2 · #2 镜中人').click()
  await objects.getByLabel('单独制作这个参与者').check()
  await save()
  await button('安排第 1 场 · 3 · #1 林渡').click()
  await objects.getByLabel('单独制作媒介物件').check()
  await save()
  await button('林渡 · 新建形象').first().click()
  await objects.getByLabel('形象名称').fill('室内')
  await objects.getByLabel('共同描述').fill('灰衣')
  await save('保存形象')
  await button('第 1 场 · 林渡用途').first().click()
  await objects.getByLabel('本场默认形象').selectOption({ label: '室内' })
  await objects.getByLabel('本场差异').fill('挽袖')
  const plan = await save('保存用途')
  assert.deepEqual(plan.structured_script.scenes, adopted.structured_script.scenes)
  assert.deepEqual(plan.production_objects.map(row => row.uses.map(use => use.item_id)), [
    ['sync', 'still', 'film', 'memory', 'phone'], ['turn'], ['still'], ['call'],
  ])
  await page.reload()
  await button(plan.name).click()
  await voice.waitFor()
  await verify()
  assert.equal(await objects.getByRole('button', { name: /^选用档案照 · / }).count(), 5)
  assert.equal(await button('选用档案照 · 第 1 场 · 6 · #3 报幕者').count(), 0)
  assert.equal(await button('选用档案照 · 第 1 场 · 7 · #1 林渡').count(), 0)
  const reopened = await objects.innerText()
  for (const pattern of [/林渡.*在场.*同步倒影/, /镜中人.*单独制作/, /林渡.*媒介呈现.*旧照片/,
    /林渡.*银幕.*投影录像/, /林渡.*回忆.*转身/, /报幕者.*隔门喊话/]) assert.match(reopened, pattern)
  assert.match(reopened, /林渡.*同步倒影.*室内.*灰衣.*挽袖/)
  assert.match(reopened, /林渡.*仅出声.*媒介呈现.*广播.*请稍候/)
  assert.doesNotMatch(reopened, /请稍候.*(灰衣|挽袖)/)
  await button('安排第 1 场 · 7 · #1 林渡').click()
  assert.equal(await objects.getByLabel('本次形象').count(), 0)
  await objects.screenshot({ path: output + '/reopened.png' })
  assert.deepEqual(await send(path + '/shooting-plans/' + plan.id), plan)
  const after = await send(controls)
  for (const key of ['direction_calls', 'analysis_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log('重开、组合方式和调用核验通过')
} finally {
  await cleanup()
}
