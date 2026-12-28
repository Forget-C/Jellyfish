import { personLayouts, tabTo } from './personLayouts.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))

// 换角后按来源任务核对原套和新人重制套，页面往返须保持选角和实收不变。
export async function checkCastLayouts({ device, origin, target, role, primary, first, replacement, source, remake, final, controls, send, entity }) {
  const task = final.flatMap(look => look.tasks).find(row => row.archived_file_id === source.file_id)
  const before = await send(controls)
  for (const { width, height, theme, language } of personLayouts) {
    const touch = width < 800
    const keyboard = width === 1366
    const page = await device({ viewport: { width, height }, hasTouch: touch })
    const key = [width + 'x' + height, theme, language].join('/')
    const t = text => language === 'en-US' ? english[text] ?? text : text
    const button = name => page.getByRole('button', { name: t(name), exact: true })
    const act = async item => {
      await item.scrollIntoViewIfNeeded()
      if (keyboard) {
        await tabTo(page, item.and(page.locator(':not(:disabled)')))
        await page.keyboard.press('Enter')
      } else if (touch) await item.tap()
      else await item.click()
    }
    const img = file => page.locator('img[src*="' + file + '"]')
    const close = async dialog => {
      if (keyboard) {
        await page.keyboard.press('Escape')
      } else await act(dialog.locator('.ant-modal-close'))
      await dialog.waitFor({ state: 'hidden' })
    }
    try {
      await page.addInitScript(({ theme, language }) => {
        localStorage.setItem('jellyfish_appearance', theme)
        localStorage.setItem('jellyfish_language', language)
      }, { theme, language })
      await page.goto(origin + '/projects/' + target.id + '?tab=roles', { timeout: 60000 })
      await button(role.name).waitFor()
      page.setDefaultTimeout(7000)
      assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height])
      await act(button(role.name))
      const cast = button(t('默认演员 · {{name}}').replace('{{name}}', replacement.name))
      await act(cast)
      const picker = page.getByRole('dialog', { name: t('选择本项目演员') })
      await picker.getByText(t('当前选角'), { exact: true }).waitFor()
      await picker.getByPlaceholder(t('搜索名称或描述')).fill(first.name)
      const card = picker.locator('div.flex').filter({ has: img(primary.file_id) }).last()
      await act(card.getByRole('button', { name: t('查看档案') }))
      const profile = page.getByRole('dialog', { name: t('演员档案 · {{name}}').replace('{{name}}', first.name) })
      await profile.locator('img[src*="' + primary.file_id + '"]').evaluate(node => node.decode())
      await close(profile)
      const choice = card.getByRole('radio')
      if (keyboard) {
        await tabTo(page, choice)
        await page.keyboard.press('Space')
      } else await act(choice)
      assert.ok(await choice.isChecked())
      const change = await picker.locator('.ant-modal-footer [role="status"]').innerText()
      assert.ok(change.includes(first.name) && change.includes(replacement.name))
      await button('保存选角').click({ trial: true })
      if (keyboard) await choice.and(page.locator(':focus')).waitFor()
      await close(picker)
      await cast.waitFor()
      const draft = page.getByRole('textbox', { name: t('角色设定'), exact: true })
      await draft.fill(key)
      const pictures = page.getByRole('tab', { name: t('图片'), exact: true })
      const compact = await pictures.isVisible()
      if (width >= 1440) assert.ok(!compact)
      if (touch || height < 450) assert.ok(compact)
      if (compact) await act(pictures)
      else assert.ok((await button('定妆照').boundingBox()).x > (await cast.boundingBox()).x)
      await act(button('定妆照'))
      const select = name => act(page.locator('button[aria-pressed]').filter({ has: page.getByText(name, { exact: true }) }))
      const group = file => page.getByRole('group').filter({ has: img(file) })
      await select(remake.name)
      await group(remake.images[0].file_id).getByText(replacement.id, { exact: true }).waitFor()
      await select('工装')
      const old = group(source.file_id)
      await old.getByText(first.id, { exact: true }).first().waitFor()
      await old.getByText(t('保留此图用于当前选角')).scrollIntoViewIfNeeded()
      assert.ok((await old.innerText()).includes(replacement.name))
      const body = page.locator('.ant-modal-body').filter({ has: old }).last()
      const layout = await body.evaluate(n => [n.clientWidth, n.scrollWidth, n.clientHeight, n.scrollHeight])
      assert.ok(layout[0] >= layout[1] - 1 && layout[2] > 0)
      if (height < 450) assert.ok(layout[2] < layout[3])
      await act(old.getByRole('button', { name: new RegExp('^' + t('放大')) }))
      const preview = page.locator('.ant-image-preview-img')
      await preview.evaluate(node => node.decode())
      assert.ok((await preview.getAttribute('src')).includes(source.file_id))
      if (keyboard) await page.keyboard.press('Escape')
      else await act(page.locator('.ant-image-preview-close'))
      await preview.waitFor({ state: 'hidden' })
      await act(old.getByRole('button', { name: t('本图生成记录') }))
      const record = page.getByRole('dialog', { name: t('生成记录'), exact: true })
      await record.getByText(task.task_id, { exact: true }).waitFor()
      assert.ok((await record.innerText()).includes(first.id))
      const identity = record.getByRole('img', { name: new RegExp(t('身份参考')) }).and(img(primary.file_id))
      await identity.scrollIntoViewIfNeeded()
      await identity.evaluate(n => n.decode())
      await act(record.getByRole('button', { name: t('查看原任务') }))
      const detail = page.getByRole('dialog', { name: t('任务结果'), exact: true })
      await detail.getByRole('img', { name: new RegExp(t('身份参考')) }).and(img(primary.file_id)).first().scrollIntoViewIfNeeded()
      assert.ok((await detail.innerText()).includes(task.task_id))
      await close(detail)
      await act(button('返回档案照'))
      await button('定妆照').and(page.locator(':focus')).waitFor()
      await page.getByRole('button', { name: '工装', exact: true, pressed: true }).waitFor()
      if (compact) await act(page.getByRole('tab', { name: t('设定'), exact: true }))
      assert.equal(await draft.inputValue(), key)
      await cast.waitFor()
      assert.equal(await page.getByRole('textbox', { name: t('名称'), exact: true }).inputValue(), role.name)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      assert.equal((await send(entity)).default_actor_id, replacement.id)
      process.stdout.write(['PASS', key, compact ? 'tabs' : 'columns', keyboard ? 'keyboard' : touch ? 'touch' : 'mouse', ...layout].join(' ') + '\n')
    } catch (error) {
      process.stdout.write(key + ' ' + (await page.locator('body').innerText()).slice(-1600) + '\n')
      throw error
    } finally {
      await page.context().close()
    }
  }
  const after = await send(controls)
  assert.deepEqual(after.media_calls, before.media_calls)
  assert.deepEqual(after.calls, before.calls)
}
