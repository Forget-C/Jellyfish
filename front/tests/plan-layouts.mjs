import assert from 'node:assert/strict'
import { createActorCopies } from './plan-actor-copies.mjs'
import { personLayouts } from './personLayouts.mjs'
import english from '../src/locales/en-US/ui.json' with { type: 'json' }

export async function checkLayouts({ page, read, send, target, button, studio, output, role, second, third, controls, before, batch, add }) {
  const create = (kind, name, data) => send(studio + '/entities/' + kind, { id: crypto.randomUUID(), project_id: 'canvas-project', name, ...data })
  for (let i = 0; i < 7; i++) await create('actor', '群众' + i)
  const { library, actors } = await createActorCopies({ studio, send, read })
  const { name } = library
  const other = await create('character', '青年林渡', { default_actor_id: actors[0].id, description: '青年病人' })
  await button(/选用制作角色.*#2 青年林渡/).first().click()
  await page.getByText('青年病人', { exact: true }).click()
  await button('本场选用').click()
  await button('方案选角').nth(2).waitFor()
  let plan = await read(target)
  const url = page.url()
  await button('返回画布列表').click()
  const photo = () => plan.production_objects.flatMap(o => o.uses)
    .find(u => u.item_id === 'i1' && u.participant_id === 'p1').look_photo
  const narrow = process.argv.includes('--narrow')
  const layouts = personLayouts.filter(row => (row.width < 1024) === narrow).sort((a, b) => a.height - b.height)
  assert.equal(new Set(layouts.map(row => row.key)).size, 20)
  for (const [index, { width, height, theme, language, key }] of layouts.entries()) {
    console.log('start', key, url, plan.id)
    try {
      const t = s => language === 'en-US' ? english[s] ?? s : s
      const btn = s => button(t(s))
      const act = async item => {
        console.log(key, String(item))
        if (narrow) await item.tap()
        else await item.click()
      }
      const shot = step => page.screenshot({ path: output + '/' + key + '-' + step + '.png' })
      const focus = async item => {
        await item.and(page.locator(':focus')).waitFor()
        assert.ok(await item.evaluate(node => {
          const r = node.getBoundingClientRect()
          return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth
        }))
      }
      const save = async (item, status = 200) => {
        const request = page.waitForResponse(r => r.url().endsWith(new URL(target).pathname) && r.request().method() === 'PUT')
        await act(item)
        const response = await request
        assert.equal(response.status(), status, await response.text())
        if (status === 200) plan = (await response.json()).data
        assert.deepEqual(await read(target), plan)
        console.log(key, plan.id, plan.revision, status)
      }
      await page.setViewportSize({ width, height })
      await page.evaluate(({ theme, language }) => {
        localStorage.setItem('jellyfish_appearance', theme)
        localStorage.setItem('jellyfish_language', language)
      }, { theme, language })
      if (narrow) {
        const chapters = new URL(url)
        chapters.searchParams.delete('canvases')
        await page.goto(chapters.href)
        assert.ok(await page.evaluate(() => navigator.maxTouchPoints > 0))
        const menu = btn('打开项目导航')
        await act(menu)
        const navigation = page.getByRole('navigation', { name: t('项目导航') })
        await navigation.locator('[aria-current="page"]').waitFor()
        await shot('menu')
        await act(page.locator('.ant-drawer-close'))
        await navigation.waitFor({ state: 'hidden' })
        await focus(menu)
      }
      await page.goto(url, { timeout: 25000 })
      await act(button(plan.name))
      const row = who => button(new RegExp(t('选用定妆照') + '.*' + who)).first().locator('..')
      const openCast = async (who, usual, actor) => {
        const root = row(who)
        const project = t('项目默认演员') + ' · ' + usual
        const current = t('本方案演员') + ' · ' + (actor ? actor.name + ' · ' + actor.id : t('未选角'))
        await root.getByText(project).waitFor()
        await root.getByText(current, { exact: true }).waitFor()
        await act(root.getByRole('button', { name: t('方案选角'), exact: true }))
        await picker.getByText(project).waitFor()
        await picker.getByText(current, { exact: true }).waitFor()
        console.log(key, who, project, current)
      }
      const picker = page.getByRole('dialog', { name: t('选择本项目演员') })
      const nurse = '#1 护士'
      const youth = '#2 青年林渡'
      const entry = button(new RegExp(t('选用定妆照') + '.*' + nurse)).first()
      await entry.waitFor()
      const actual = await page.evaluate(() => [innerWidth, innerHeight, document.querySelector('.app-shell').dataset.appearance, document.documentElement.lang])
      console.log(key, actual)
      assert.deepEqual(actual, [width, height, theme, language])
      await openCast(youth, name + ' · ' + actors[0].id, plan.plan_cast?.[other.id])
      const choice = actor => picker.getByRole('radio', { name: actor.name + ' · ' + actor.id, exact: true })
      if (!index) {
        await act(choice(actors[1]))
        await save(btn('确认方案选角'))
        assert.equal(plan.plan_cast[other.id].id, actors[1].id)
      } else await act(picker.locator('.ant-modal-close'))
      await picker.waitFor({ state: 'hidden' })
      await openCast(nurse, '张晨', plan.plan_cast?.[role])
      await act(btn('从资产库导入演员'))
      const drawer = page.getByRole('dialog', { name: t('从资产库导入'), exact: true })
      await act(button(t('选择{{name}}').replace('{{name}}', name)))
      await drawer.getByText(library.id, { exact: true }).waitFor()
      for (const copy of actors) {
        await drawer.getByText(copy.id, { exact: true }).scrollIntoViewIfNeeded()
        await shot('library-' + copy.id)
      }
      await act(drawer.getByRole('button', { name: t('返回'), exact: true }))
      await act(btn('放弃修改并离开'))
      await drawer.waitFor({ state: 'hidden' })
      assert.deepEqual(await read(target), plan)
      await act(row(nurse).getByRole('button', { name: t('方案选角'), exact: true }))
      await act(picker.locator('.ant-pagination-next'))
      await picker.getByRole('radio', { name: /张晨/ }).waitFor()
      await act(picker.locator('.ant-pagination-prev'))
      for (const copy of actors) {
        const label = choice(copy).locator('xpath=ancestor::label')
        await label.locator('..').getByText(t('资产库导入'), { exact: true }).waitFor()
        await label.scrollIntoViewIfNeeded()
        assert.ok(await label.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
      }
      const actor = actors[index % 2]
      await act(choice(actor))
      await act(picker.locator('div.flex').filter({ has: page.getByRole('radio', { name: new RegExp(actor.id) }) }).getByRole('button', { name: t('查看档案') }))
      const profile = page.getByRole('dialog', { name: new RegExp(actor.name) })
      await profile.getByText(t('暂无档案照')).waitFor()
      await shot('profile')
      await act(profile.locator('.ant-modal-close'))
      assert.ok(await choice(actor).isChecked())
      await picker.getByRole('status').filter({ hasText: actor.id }).waitFor()
      await picker.getByText(t('应用于本方案该角色未局部指定的出镜。保留项目默认、其他方案、已有定妆照和任务。')).waitFor()
      await shot('cast')
      await save(btn('确认方案选角'))
      await picker.waitFor({ state: 'hidden' })
      assert.equal(plan.plan_cast[role].id, actor.id)
      const trigger = row(nurse).getByRole('button', { name: t('方案选角'), exact: true })
      await focus(trigger)
      if (width === 1366 || width === 768 || width === 767) {
        await page.keyboard.press('Tab')
        await page.keyboard.press('Shift+Tab')
        await focus(trigger)
        assert.ok(await trigger.evaluate(node => node.matches(':focus-visible')))
      }
      await shot('row')
      const dialog = page.getByRole('dialog', { name: new RegExp(t('选用定妆照')) })
      const figure = image => dialog.locator('figure').filter({ has: page.locator('img[src*="' + image.file_id + '"]') })
      const purpose = dialog.getByLabel(t('参考用途'), { exact: true })
      const selected = () => dialog.getByRole('radio', { checked: true }).evaluateAll(inputs => inputs.map(input => input.value))
      await act(entry)
      await act(dialog.getByRole('button', { name: t('新建定妆照'), exact: true }))
      await dialog.getByLabel(t('套名')).fill('夜班')
      await act(btn('取消新建'))
      const preview = figure(second).getByRole('button')
      const original = await selected()
      await act(preview)
      const image = page.locator('.ant-image-preview-img[src*="' + second.file_id + '"]')
      await image.waitFor()
      await image.evaluate(img => img.decode())
      await shot('preview')
      await act(page.locator('.ant-image-preview-close'))
      await image.waitFor({ state: 'hidden' })
      await focus(preview)
      assert.deepEqual(await selected(), original)
      assert.deepEqual(await read(target), plan)
      await act(figure(second).getByRole('radio'))
      const text = '递水时核对右侧袖口、名牌、手腕与水杯之间的位置。'.repeat(4) + key
      await purpose.fill(text)
      await save(btn('保存到本次出镜'))
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(photo().look_image_id, second.id)
      assert.equal(photo().purpose, text)
      await act(entry)
      if (narrow) {
        await act(purpose)
        await purpose.fill('草稿' + key)
        assert.equal(await purpose.inputValue(), '草稿' + key)
      }
      await act(btn('查看选图依据'))
      await page.getByRole('dialog', { name: new RegExp(t('选图依据')) }).getByText('工装').waitFor()
      await page.getByRole('img', { name: t('当时选图') }).evaluate(img => img.decode())
      await shot('source')
      await act(button(t('查看资料 · {{name}}').replace('{{name}}', '护士')))
      await act(btn('返回编辑'))
      await act(btn('返回选图'))
      await focus(btn('查看选图依据'))
      assert.deepEqual(await selected(), [second.id])
      assert.equal(await purpose.inputValue(), narrow ? '草稿' + key : text)
      if (narrow) await purpose.fill(text)
      const next = dialog.getByRole('radio', { name: /晚宴/ })
      await act(next)
      const replacement = await next.inputValue()
      await act(btn('跨场统一更新'))
      const comparison = page.getByRole('dialog', { name: t('跨场统一更新') })
      const check = comparison.getByRole('checkbox', { name: /护士递水/ })
      const section = comparison.getByRole('region', { name: /护士递水/ })
      assert.ok((await section.innerText()).includes(text))
      assert.ok((await section.innerText()).includes(replacement))
      assert.ok((await section.innerText()).includes(second.id))
      await shot('before')
      await act(check)
      await comparison.getByRole('heading', { name: /护士回头/ }).scrollIntoViewIfNeeded()
      const scroll = await comparison.locator('.ant-modal-body').evaluate(node => node.scrollTop)
      console.log(key, 'scroll', scroll)
      if (height <= 440) assert.ok(scroll > 0)
      await shot('after')
      await save(button(t('应用所选') + ' · 1'))
      await dialog.waitFor({ state: 'hidden' })
      await focus(entry)
      assert.equal(photo().look_image_id, replacement)
      await act(btn('返回画布列表'))
      await act(button(plan.name))
      await openCast(nurse, '张晨', actor)
      await act(picker.locator('.ant-modal-close'))
      const temp = await batch('临时' + index, [{ ...await add('purple'), view_angle: 'FRONT' }])
      const look = (await read(studio + '/entities/character/' + role + '/looks')).find(row => row.id === temp.id)
      const { id, character_id, name: title, images, references, preferred, description, costume, props, requirements, hair_makeup } = look
      const stale = images[0]
      await act(entry)
      await figure(stale).getByRole('radio').waitFor()
      assert.deepEqual(await selected(), [replacement])
      await act(figure(stale).getByRole('radio'))
      await send(studio + '/entities/character/' + role + '/looks/' + temp.id + '/images/' + stale.id, {
        id, character_id, name: title, images, references, preferred, description, costume, props, requirements, hair_makeup,
      }, 'DELETE')
      await save(btn('保存到本次出镜'), 409)
      await act(btn('重新核实套内图片'))
      const error = dialog.getByText(t('所选成员已失效，请为本次出镜重新选图'))
      await error.waitFor()
      await error.scrollIntoViewIfNeeded()
      await shot('invalid')
      await act(figure(third).getByRole('radio'))
      await save(btn('保存到本次出镜'))
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(photo().look_image_id, third.id)
      await act(btn('返回画布列表'))
      console.log('passed', key, plan.id, plan.revision, actor.id, second.id, replacement, stale.id, third.id)
    } catch (error) {
      console.error(key, error, (await page.locator('body').innerText()).slice(-2200))
      await page.screenshot({ path: output + '/' + key + '-failure.png' })
      throw error
    }
  }
  const after = await send(controls)
  assert.deepEqual(after.calls, before.calls)
  assert.deepEqual(after.analysis_calls, before.analysis_calls)
}
