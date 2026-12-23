import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-undo-', port: 4920, apiPort: 8920,
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-relations'
  const person = (display_name, identification, summary) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, summary, kind: 'person' },
  })
  const jiang = await person('江涛', '剧作家')
  const lin = await person('林渡', '工程师', '哥哥的本名为江涛')
  const save = (scope, edit = {}) => send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: jiang.id, target_id: lin.id,
    semantic: 'older_sibling', scope, kinship_type: '收养', term: '哥哥',
    evidence: '林渡由江家收养，江涛为长兄', confirmed_setting: true, ...edit,
  })
  const edge = await save('少年')
  const people = path.replace('story-relations', 'story-identities')
  const changes = path.replace('story-relations', 'story-changes')
  const open = async view => {
    await view.goto(origin + '/projects/' + id)
    await view.getByText('故事资料', { exact: true }).first().click()
  }
  await open(page)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  const restore = async key => {
    await click('撤销操作')
    const dialog = page.getByRole('dialog')
    const preview = () => dialog.getByRole('button', { name: '预览撤销' }).click()
    await preview()
    await dialog.getByText(/可直接恢复/).waitFor()
    await click('取消撤销')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal((await send(changes + '/undo'))[0].change_id, key)
    await click('撤销操作')
    await preview()
    await click('确认撤销')
    await dialog.getByText(/已撤销 1 项/).waitFor()
    await dialog.getByRole('button', { name: /完 *成/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await send(changes + '/undo'), [])
    for (const side of [jiang, lin]) {
      const [row] = (await send(path + '/' + side.id)).items
      assert.equal(row.scope, '少年')
      assert.equal(row.id, edge.id)
    }
    const facts = await send(path.replace('story-relations', 'story-evidence/relation/') + edge.id)
    assert.deepEqual(facts.decisions.map(row => row.request_id), [edge.request_id])
  }
  for (const edit of [{ scope: '青年' }, { unlink: true }]) {
    const items = [{ relation_id: edge.id, ...edit }]
    const { basis } = await send(changes + '/preview', { items })
    const key = crypto.randomUUID()
    await send(changes, { items, basis, request_id: key })
    await restore(key)
  }
  const third = await person('姜先生', '笔名')
  const pair = { keep: third.id, absorb: jiang.id }
  const merge = await send(people + '/merge/preview', pair)
  const key = crypto.randomUUID()
  await send(people + '/merge', { ...pair, request_id: key, basis: merge.basis,
    choices: Object.fromEntries(merge.conflicts.map(field => [field, 'keep'])) })
  await restore(key)
  const split = path.replace('story-relations', 'story-splits')
  const plan = await send(split + '/preview', { identity_id: jiang.id })
  const receipt = await send(split, { identity_id: jiang.id, names: ['江涛', '江甲'], retain: 0,
    request_id: crypto.randomUUID(), basis: plan.basis, assignments: { [edge.id]: 1,
      ...Object.fromEntries(plan.facts.filter(f => f.field === 'identification').map(f => [f.id, 0])) } })
  await restore(receipt.request_id)
  assert.equal((await send(people + '/' + receipt.results[1].id)).merged_into, jiang.id)
  const edit = await save('幼年')
  const unlink = await save('成年')
  const conflict = await save('暮年')
  const unrelated = await save('过去')
  const items = [{ relation_id: edit.id, scope: '童年' }, { relation_id: unlink.id, unlink: true },
    { relation_id: conflict.id, unlink: true }]
  const { basis } = await send(changes + '/preview', { items })
  await send(changes, { items, basis, request_id: crypto.randomUUID() })
  await save('后续修订', { relation_id: edit.id, expected_revision: 2 })
  await save('无关新值', { relation_id: unrelated.id, expected_revision: 1 })
  await save('暮年')
  await click('撤销操作')
  await click('预览撤销')
  await page.getByRole('button', { name: '逐项核对' }).waitFor({ timeout: 5000 })
  assert.equal(await page.getByText('当前资料', { exact: true }).first().isVisible(), false)
  const review = page.getByRole('button', { name: '逐项核对' })
  await review.press('Enter')
  assert.match(await page.locator(':focus').innerText(), /1 \/ [23]/)
  await page.getByRole('button', { name: '下一项' }).click()
  assert.match(await page.locator(':focus').innerText(), /2 \/ [23]/)
  await page.getByRole('button', { name: '返回总览' }).press('Enter')
  assert.ok(await review.evaluate(el => document.activeElement === el))
  await page.getByRole('button', { name: '查看明细' }).click()
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.getByRole('checkbox', { name: /需取舍/ }).isChecked(), false)
  assert.equal(await dialog.getByRole('checkbox', { name: /不可恢复/ }).isDisabled(), true)
  await click('确认撤销')
  await dialog.getByText(/保留 2 项/).waitFor()
  await dialog.getByRole('button', { name: /完 *成/ }).click()
  const rows = (await send(path + '/' + lin.id)).items
  assert.deepEqual(rows.map(row => row.scope).sort(), ['少年', '后续修订', '成年', '无关新值', '暮年'].sort())
  assert.ok(rows.some(row => row.id === unlink.id))
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await reopened.goto(origin + '/projects/' + id + '?tab=story')
  await reopened.getByRole('button', { name: /江涛.*剧作家/ }).click()
  await reopened.getByRole('button', { name: /林渡.*少年/ }).waitFor()
  await reopened.getByRole('button', { name: '撤销操作' }).press('Enter')
  await reopened.getByText('暂无可撤销操作').waitFor()
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story undo browser checks passed')
} finally {
  await cleanup()
}
