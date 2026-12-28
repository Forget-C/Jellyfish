import assert from 'node:assert/strict'
import { tabTo } from './personLayouts.mjs'

export async function checkInteraction({ page, read, send, target, button, studio, output, role, second, third, base, controls, before }) {
  const name = '江涛·海岸医院急诊室夜班护士长特别出演'
  const create = () => send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: 'canvas-project', name })
  const actors = [await create(), await create()]
  let plan = await read(target)
  const photo = () => plan.production_objects.flatMap(row => row.uses)
    .find(use => use.item_id === 'i1' && use.participant_id === 'p1').look_photo
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const entry = button(/选用定妆照.*#1 护士/).first()
  const cast = button('方案选角').first()
  const picker = page.getByRole('dialog', { name: '选择本项目演员' })
  const comparison = page.getByRole('dialog', { name: '跨场统一更新' })
  const purpose = dialog.getByLabel('参考用途')
  const figure = image => dialog.locator('figure').filter({ has: page.locator('img[src*="' + image.file_id + '"]') })
  for (const mode of ['keyboard', 'mouse', 'touch']) {
    const keyboard = mode === 'keyboard'
    const touch = mode === 'touch'
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    console.log(mode, await page.evaluate(() => [innerWidth, innerHeight, document.querySelector('.app-shell').dataset.appearance, document.documentElement.lang, navigator.maxTouchPoints]))
    const capture = async (step, expected) => {
      if (expected) {
        await expected.and(page.locator(':focus')).waitFor()
        assert.ok(await expected.evaluate(node => {
          const rect = node.getBoundingClientRect()
          return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth
        }))
      }
      console.log(step, await page.evaluate(() => document.activeElement.outerHTML.slice(0, 180)))
      await page.screenshot({ path: output + '/' + mode + '-' + step + '.png' })
    }
    const edit = async text => {
      if (keyboard) {
        await tabTo(page, purpose)
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.insertText(text)
      } else {
        if (touch) await purpose.tap()
        await purpose.fill(text)
      }
      assert.equal(await purpose.inputValue(), text)
    }
    const act = async item => {
      console.log(mode, String(item))
      if (keyboard) {
        await tabTo(page, item)
        await page.keyboard.press(await item.evaluate(el => el.matches('input')) ? 'Space' : 'Enter')
      } else if (touch) await item.tap()
      else await item.click()
    }
    const select = async item => {
      if (keyboard) {
        const group = item.locator('xpath=ancestor::*[@role="radiogroup"][1]')
        const options = group.getByRole('radio')
        const current = group.getByRole('radio', { checked: true })
        await tabTo(page, await current.count() ? current : options.first())
        for (let i = 0; i < await options.count() && !await item.isChecked(); i++) {
          await page.keyboard.press('ArrowRight')
        }
        if (!await item.isChecked()) await page.keyboard.press('Space')
      } else await act(item)
      assert.ok(await item.isChecked())
    }
    const save = async (item, status = 200) => {
      await Promise.all([page.waitForResponse(r => r.url().endsWith(new URL(target).pathname) && r.request().method() === 'PUT').then(async r => {
        assert.equal(r.status(), status, await r.text())
        if (status === 200) plan = (await r.json()).data
        assert.deepEqual(await read(target), plan)
        console.log(plan.id, plan.revision, status)
      }), act(item)])
    }
    assert.match(await cast.locator('..').innerText(), /#1 护士.*护士递水/)
    await act(cast)
    await picker.getByText(/项目默认演员 · 张晨/).waitFor()
    const actor = actors[mode === 'mouse' ? 1 : 0]
    const choice = row => picker.getByRole('radio', { name: new RegExp(row.id) })
    await choice(actor).waitFor()
    assert.equal(await picker.getByRole('radio', { name: new RegExp(name) }).count(), 2)
    await select(choice(actors.find(row => row.id !== actor.id)))
    await select(choice(actor))
    await picker.getByText(/应用于本方案该角色未局部指定的出镜/).waitFor()
    await picker.getByRole('status').filter({ hasText: actor.id }).waitFor()
    await capture('cast')
    assert.deepEqual(await read(target), plan)
    await save(button('确认方案选角'))
    await picker.waitFor({ state: 'hidden' })
    assert.equal(plan.plan_cast[role].id, actor.id)
    await capture('cast-return', cast)
    await act(entry)
    const preview = figure(second).getByRole('button')
    await preview.waitFor()
    const selected = () => dialog.getByRole('radio', { checked: true }).evaluateAll(inputs => inputs.map(input => input.value))
    const original = await selected()
    await act(preview)
    const large = page.locator('.ant-image-preview-img[src*="' + second.file_id + '"]')
    await large.waitFor()
    await capture('preview')
    if (keyboard) await page.keyboard.press('Escape')
    else await act(page.locator('.ant-image-preview-close'))
    await large.waitFor({ state: 'hidden' })
    await capture('preview-return', preview)
    assert.deepEqual(await selected(), original)
    assert.deepEqual(await read(target), plan)
    await select(figure(second).getByRole('radio'))
    await edit('递水')
    await save(button('保存到本次出镜'))
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(photo().look_image_id, second.id)
    assert.equal(photo().purpose, '递水')
    await capture('save-return', entry)
    await act(entry)
    await edit('临时用途')
    await act(button('查看选图依据'))
    await act(button('查看资料 · 护士'))
    await act(button('返回编辑'))
    await capture('detail-return', button('查看资料 · 护士'))
    await act(button('返回选图'))
    assert.equal(await purpose.inputValue(), '临时用途')
    await capture('source-return', button('查看选图依据'))
    await edit('递水')
    const replacement = dialog.getByRole('radio', { name: /晚宴/ })
    await select(replacement)
    const replacementId = await replacement.inputValue()
    await act(button('跨场统一更新'))
    const check = comparison.getByRole('checkbox', { name: /护士递水/ })
    await act(check)
    await act(button('取消更新'))
    await comparison.waitFor({ state: 'hidden' })
    await capture('cancel-return', button('跨场统一更新'))
    assert.deepEqual(await read(target), plan)
    await act(button('跨场统一更新'))
    await act(check)
    await save(button(/应用所选.*1/))
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(photo().look_image_id, replacementId)
    await capture('apply-return', entry)
    if (touch) {
      await act(entry)
      await select(figure(third).getByRole('radio'))
      await send(base + '/images/' + third.id, undefined, 'DELETE')
      await save(button('保存到本次出镜'), 409)
      await act(button('重新核实套内图片'))
      await dialog.getByText(/所选成员已失效/).waitFor()
      await capture('invalid', dialog.locator(':focus').filter({ hasText: /所选成员已失效/ }))
      await select(figure(second).getByRole('radio'))
      await save(button('保存到本次出镜'))
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(photo().look_image_id, second.id)
      await capture('reselected', entry)
    }
  }
  const after = await send(controls)
  assert.deepEqual(after.analysis_calls, before.analysis_calls)
  assert.deepEqual(after.calls, before.calls)
}
