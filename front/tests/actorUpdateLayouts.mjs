import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))

const sizes = [[683, 384], [1440, 900], [375, 768], [390, 844], [767, 800], [768, 800],
  [1024, 440], [1024, 768], [1366, 768], [1920, 1080]]

export async function actorUpdateLayouts({ device, origin, send, snapshot, libraryUrl, edited }) {
  const changes = { name: '江涛LongNameLongNameLongName', hair: '长发', age_appearance: '中年',
    build: '健壮', supplementary_info: '左撇子', tags: ['都市'], style: '动漫3D', visual_style: '动漫' }
  const original = Object.fromEntries(Object.keys(changes).map(k => [k, edited[1].actor[k]]))
  await send(libraryUrl, { ...changes, expected_settings: original }, 'PATCH')
  const before = await snapshot()
  const [, library, project] = before
  const source = library.photos.find(row => row.is_primary)
  const old = project.photos.find(row => row.is_primary)
  for (const [width, height] of sizes) for (const theme of ['mist', 'solid']) for (const language of ['en-US', 'zh-CN']) {
    const touch = width < 800
    const keyboard = width === 1440
    const page = await device({ viewport: { width, height }, hasTouch: touch })
    const t = name => language === 'en-US' ? english[name] ?? name : name
    const role = (type, name) => page.getByRole(type, { name, exact: true })
    const button = name => role('button', t(name))
    const choice = label => role('checkbox', t(label) + ' #' + source.id)
    const act = async item => {
      await item.scrollIntoViewIfNeeded()
      if (keyboard) return item.press(await item.getAttribute('type') === 'checkbox' ? 'Space' : 'Enter')
      return touch ? item.tap() : item.click()
    }
    const visible = async item => {
      await item.scrollIntoViewIfNeeded()
      await page.waitForFunction(node => {
        const box = node.getBoundingClientRect()
        return document.documentElement.scrollWidth <= innerWidth && box.x >= -1 && box.right <= innerWidth + 1 &&
          node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }, await item.elementHandle())
    }
    try {
      await page.addInitScript(({ theme, language }) => {
        localStorage.setItem('jellyfish_appearance', theme)
        localStorage.setItem('jellyfish_language', language)
      }, { theme, language })
      await page.goto(origin + '/projects/' + project.actor.project_id + '?tab=actors')
      await button(project.actor.name).or(button(before[3].actor.name)).first().waitFor({ timeout: 60000 })
      if (!await button(project.actor.name).isVisible()) await act(button('下一页'))
      page.setDefaultTimeout(5000)
      assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height])
      await act(button(project.actor.name))
      await act(button('更多操作'))
      await act(role('menuitem', t('从导入来源更新项目')))
      await visible(page.getByText(t('资产库') + ' · ' + changes.name + ' → ' + t('项目资源') + ' · ' + project.actor.name, { exact: true }))
      await act(choice('设为主图'))
      await act(choice('设为视角默认'))
      assert.ok(await choice('追加档案照').isChecked())
      await act(button('紧凑布局'))
      const field = role('region', t('补充信息'))
      await act(field.getByRole('button', { name: language === 'zh-CN' ? /^手\s*改$/ : t('手改') }))
      const input = field.getByRole('textbox')
      await input.fill('惯用左手')
      await act(button('预览更新'))
      await visible(page.getByText(t('追加档案照') + ' · 1', { exact: true }))
      await visible(page.getByText('#' + source.id, { exact: true }))
      for (const row of project.photos) await visible(page.getByText(t('保留档案照') + ' · #' + row.id, { exact: true }))
      for (const label of ['设为主图', '设为视角默认']) {
        await visible(page.getByText(t(label) + ' · #' + old.id + ' → ' + t('追加档案照') + ' #' + source.id))
      }
      await visible(button('确认更新'))
      await act(button('取消预览'))
      await button('预览更新').and(page.locator(':focus')).waitFor()
      assert.equal(await input.inputValue(), '惯用左手')
      assert.ok(await choice('设为主图').isChecked() && await choice('设为视角默认').isChecked())
      await input.fill('继续编辑')
      assert.deepEqual(await snapshot(), before)
      await act(button('返回编辑'))
      await button('更多操作').and(page.locator(':focus')).waitFor()
      process.stdout.write(['PASS', width, height, language, theme, 'preview-focus', 'menu-focus'].join(' ') + '\n')
    } catch (error) {
      process.stderr.write([width, height, language, theme, await page.evaluate(() => document.activeElement.tagName)].join(' ') + '\n')
      throw error
    } finally { await page.context().close() }
  }
  await send(libraryUrl, { ...original, expected_settings: changes }, 'PATCH')
}
