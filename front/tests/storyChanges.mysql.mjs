import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-changes-', port: 4915, apiPort: 8915,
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
  const first = await save('幼年')
  await save('成年')
  await save('老年')
  const open = async view => {
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByRole('button', { name: /江涛.*剧作家/ }).click()
  }
  await open(page)
  const button = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  await button('批量修订或解除')
  const choose = async () => {
    await page.getByRole('checkbox', { name: /幼年/ }).check()
    await page.getByLabel('修订后的范围').fill('少年')
    await page.getByRole('checkbox', { name: /成年/ }).check()
    await page.getByLabel('处理方式').last().waitFor()
    await page.getByRole('group', { name: /成年/ }).getByLabel('处理方式').selectOption('unlink')
    await button('预览变更')
    const review = page.getByRole('button', { name: '逐项核对' })
    await review.waitFor({ timeout: 5000 })
    assert.equal(await page.getByText('幼年 → 少年', { exact: true }).isVisible(), false)
    await review.press('Enter')
    assert.match(await page.locator(':focus').innerText(), /1 \/ 2/)
    await page.getByRole('button', { name: '下一项' }).click()
    assert.match(await page.locator(':focus').innerText(), /2 \/ 2/)
    await page.getByRole('button', { name: '返回总览' }).press('Enter')
    assert.ok(await review.evaluate(el => document.activeElement === el))
    await button('查看明细')
    await page.getByText('幼年 → 少年', { exact: true }).waitFor()
    await page.getByText('成年 → 解除关联', { exact: true }).waitFor()
    await page.getByText(first.request_id, { exact: false }).first().waitFor()
  }
  await choose()
  await button('取消变更')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const read = async () => (await send(path + '/' + lin.id)).items.map(item => item.scope).sort()
  assert.deepEqual(await read(), ['幼年', '成年', '老年'].sort())
  await button('批量修订或解除')
  await choose()
  await save('童年', { relation_id: first.id, expected_revision: 1 })
  await button('确认提交')
  await page.getByText(/依据已变化/).waitFor()
  await button('预览变更')
  await button('查看明细')
  await page.getByText('童年 → 少年', { exact: true }).waitFor()
  await page.context().setOffline(true)
  await button('确认提交')
  await page.getByText(/结果不明/).waitFor()
  await page.context().setOffline(false)
  await button('原请求重试')
  await page.getByText(/已提交 2 项/).waitFor()
  assert.deepEqual(await read(), ['少年', '老年'].sort())
  const reopened = await device({ viewport: { width: 390, height: 844 } })
  await open(reopened)
  await reopened.getByRole('button', { name: /林渡.*少年/ }).waitFor()
  assert.equal(await reopened.getByRole('button', { name: /林渡.*成年/ }).count(), 0)
  await reopened.getByRole('button', { name: '批量修订或解除' }).press('Enter')
  await reopened.getByRole('checkbox', { name: /少年/ }).check()
  await reopened.getByLabel('处理方式').selectOption('unlink')
  await reopened.getByRole('button', { name: '预览变更' }).click()
  await reopened.getByText('少年 → 解除关联', { exact: true }).waitFor()
  assert.equal(await reopened.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await reopened.keyboard.press('Escape')
  await reopened.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log('Story changes browser checks passed')
} finally {
  await cleanup()
}
