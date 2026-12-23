import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-chapter-profiles-', port: 15103, apiPort: 18103, env: {},
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const name = field('故事身份名称')
  const kind = page.getByRole('combobox', { name: '主类型' })
  const identification = field('辨识说明')
  const url = origin + '/projects/canvas-project?tab=chapters'
  const open = async () => {
    await button(/^(原文理解|故事理解)$/).click()
    await button('故事身份').click()
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await field('章节名称').fill('两位访客')
  const text = '访客和医生。他走了。'
  await raw.fill(text)
  await raw.evaluate(el => el.setSelectionRange(0, 2))
  await open()
  await button('以选段建立身份').click()
  await name.fill('林渡')
  await kind.selectOption('person')
  await identification.fill('先到的人')
  await field('出身').fill('北方')
  await field('物种').fill('人类')
  await kind.selectOption('creature')
  await page.getByText(/出身.*北方/).waitFor()
  await button('确认改类').click()
  assert.equal(await field('物种').inputValue(), '人类')
  assert.equal(await identification.inputValue(), '先到的人')
  const select = async (start, end) => {
    await raw.focus()
    await raw.evaluate((el, range) => el.setSelectionRange(...range), [start, end])
  }
  await select(3, 5)
  await button('以选段建立身份').click()
  await name.first().fill('林渡')
  await kind.first().selectOption('person')
  await select(6, 7)
  await button('选段指向此身份').last().click()
  await page.getByText(/指向与排除/).click()
  await page.getByRole('checkbox', { name: /排除林渡.*4/ }).check()
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const { data } = await (await created).json()
  const [doctor, guest] = data.source_identities
  assert.notEqual(doctor.id, guest.id)
  assert.deepEqual(guest.references[0].excluded, [doctor.id])
  const reopen = async () => {
    await page.goto(url)
    await button(/两位访客 · 编辑章节/).click()
    await open()
  }
  await reopen()
  await kind.last().selectOption('person')
  await page.getByText('相关指代与排除 · 他 · 第 7–7 字').waitFor()
  await button('确认改类').click()
  await name.last().fill('早到的林渡')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await reopen()
  assert.equal(await name.last().inputValue(), '早到的林渡')
  assert.equal(await name.first().inputValue(), '林渡')
  assert.equal(await raw.inputValue(), text)
  assert.equal(await identification.last().inputValue(), '先到的人')
  assert.equal(await kind.last().inputValue(), 'person')
  assert.equal(await field('物种').last().inputValue(), '人类')
  await page.getByText(/指向与排除/).click()
  assert.ok(await page.getByRole('checkbox', { name: /排除林渡/ }).isChecked())
} finally {
  await cleanup()
}
