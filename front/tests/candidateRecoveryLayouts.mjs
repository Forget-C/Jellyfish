import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))
const sizes = [[683, 384], [375, 768], [1366, 768], [1024, 440], [1920, 1080],
  [1440, 900], [1024, 768], [390, 844], [767, 800], [768, 800]]

export async function candidateRecoveryLayouts({ device, origin, controls, tasks, project, first, second, spare, track, send, list }) {
  const failures = []
  for (const [width, height] of sizes) for (const theme of ['mist', 'solid']) for (const language of ['en-US', 'zh-CN']) {
    const key = [width + 'x' + height, language, theme].join('-')
    const touch = width < 800
    const page = await device({ viewport: { width, height }, hasTouch: touch })
    track(page)
    const t = name => language === 'en-US' ? english[name] ?? name : name
    const dialog = page.getByRole('dialog', { name: t('智能创建'), exact: true })
    const button = (name, root = dialog) => root.getByRole('button', { name: t(name), exact: true })
    const act = item => touch ? item.tap() : item.click()
    const hit = (name, root) => act(button(name, root))
    const row = photo => dialog.getByRole('status').filter({ hasText: photo.task })
    const batch = n => dialog.getByRole('button', { name: new RegExp('^' + t('第 {{number}} 批').replace('{{number}}', n)) })
    const visible = async item => {
      await item.waitFor()
      await page.waitForFunction(node => {
        const box = node.getBoundingClientRect()
        return box.x >= -1 && box.y >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1
      }, await item.elementHandle())
    }
    const step = async (name, action) => {
      await button(name).and(page.locator('[aria-current="step"]')).waitFor()
      await visible(button(action))
      const body = dialog.locator('.ant-drawer-body')
      await page.waitForFunction(node => node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth, await body.elementHandle())
      assert.ok(await body.evaluate(node => node.scrollHeight <= node.clientHeight || /auto|scroll/.test(getComputedStyle(node).overflowY)))
    }
    try {
      await page.addInitScript(({ theme, language }) => {
        localStorage.setItem('jellyfish_appearance', theme)
        localStorage.setItem('jellyfish_language', language)
      }, { theme, language })
      await page.goto(origin + '/projects/' + project.id + '?tab=actors')
      const create = button('新建', page).first()
      await create.waitFor({ timeout: 45000 })
      page.setDefaultTimeout(6000)
      assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height])
      await act(create)
      const entry = page.getByRole('button', { name: new RegExp('^' + t('智能创建')) })
      await visible(entry)
      await act(entry)
      await step('外貌要求', '生成候选')
      await hit('找回已提交的候选')
      await act(dialog.getByRole('button').filter({ hasText: second.task }))
      await step('生成与选择', '关闭')
      await hit('外貌要求')
      await step('外貌要求', '生成候选')
      await hit('生成与选择')
      await hit('放到右侧', row(spare))
      await act(batch(1))
      await hit('放到左侧', row(first))
      const side = name => dialog.getByRole('group', { name: t(name), exact: true })
      const left = side('左侧')
      const right = side('右侧')
      for (const [root, photo] of [[left, first], [right, spare]]) {
        await act(button('放大', root))
        const preview = page.locator('.ant-image-preview-img:visible')
        assert.ok((await preview.getAttribute('src')).includes(photo.file))
        await page.keyboard.press('Escape')
        await preview.waitFor({ state: 'hidden' })
      }
      await act(batch(2))
      await hit('放到左侧', row(second))
      await act(batch(1))
      await hit('放到右侧', row(first))
      await left.locator('img[src*="' + second.file + '"]').waitFor()
      await right.locator('img[src*="' + first.file + '"]').waitFor()
      const panel = dialog.getByRole('region', { name: t('双图比较') })
      await page.waitForFunction(node => {
        const [a, b] = Array.from(node.querySelectorAll('[role=group]'), side => side.getBoundingClientRect())
        return a.top === b.top && a.left >= -1 && a.right <= b.left && b.right <= innerWidth + 1
      }, await panel.elementHandle())
      const choose = button('选用这张图片', row(first))
      if (touch) await act(choose)
      else {
        await choose.focus()
        await page.keyboard.press('Enter')
      }
      await step('核对建档', '确认创建演员')
      const name = dialog.getByRole('textbox', { name: t('演员姓名') })
      await name.fill('江涛')
      await hit('生成与选择')
      await act(batch(2))
      await hit('选用这张图片', row(second))
      await step('核对建档', '确认创建演员')
      assert.equal(await name.inputValue(), '江涛')
      await dialog.locator('strong').filter({ hasText: project.name }).first().waitFor()
      for (const photo of [first, second]) await row(photo).locator('img[src*="' + photo.file + '"]').waitFor()
      assert.equal(await row(spare).count(), 0)
      await hit('返回')
      await hit('放弃修改', page)
      await dialog.waitFor({ state: 'hidden' })
      await create.and(page.locator(':focus')).waitFor()
      await hit('任务中心', page)
      await act(page.getByRole('dialog', { name: t('任务中心') }).getByRole('button', { name: /历\s*史|History/ }))
      const history = page.getByRole('dialog', { name: t('任务历史') })
      await hit('查看', history.locator('[data-row-key="' + first.task + '"]').filter({ hasText: t('外貌候选') }))
      await step('生成与选择', '关闭')
      await row(first).locator('img[src*="' + first.file + '"]').waitFor()
      await row(first).getByText(t('已归档，待采用')).waitFor()
      await batch(1).and(page.locator('[aria-expanded=true]')).waitFor()
      await hit('关闭')
      await dialog.waitFor({ state: 'hidden' })
      await create.waitFor()
      assert.deepEqual(await list('actor'), [])
      const results = (await send(tasks + '?project_id=' + project.id)).items
      assert.ok(results.every(item => item.status === 'succeeded' && !item.cancel_requested))
      assert.deepEqual(results.map(x => x.task_id).sort(), [first.task, second.task, spare.task].sort())
      const { media_calls, calls } = await send(controls)
      assert.deepEqual([media_calls.length, calls.length], [3, 0])
      console.log('PASS', key)
    } catch (error) {
      console.error(key, (await page.locator('body').innerText()).slice(-500))
      console.error(error)
      failures.push(key)
    } finally { await page.context().close() }
  }
  assert.deepEqual(failures, [])
}
