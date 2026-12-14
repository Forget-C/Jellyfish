import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-object-layout-', port: 4877, apiPort: 8877,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const chapters = studio + '/chapters'
  const path = chapters + '/object-layout/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const long = '海滨码头的守夜人 · The Night Watcher Along the Windward Promenade'
  const parts = ['甲组。小张。小李。', '乙组。小张。', ...Array(9).fill('甲组。小张。')]
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'object-layout', project_id: 'canvas-project', index: 0, title: long, raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: i + ' · ' + long,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 12; i++) await delay(150)
  const before = await send(review)
  const rows = before.items.filter(row => row.candidate.name === '小张')
  const story = rows[0].candidate.id

  for (let i = 0; i < 9; i++) {
    await send(studio + '/entities/character', { id: 'look' + i, name: '造型' + i + long, project_id: 'canvas-project' })
    await send(studio + '/entities/character/look' + i + '/images', { file_id: 'costume-image', is_primary: true })
  }
  await send(path + '/candidate-edits' + query, { revision: before.revision,
    changes: Object.fromEntries(rows.map((row, index) => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { story_id: story, name: index === 0 ? '林渡' : long + index, description: long.repeat(3), selected: index === 0, ...(index === 1 ? {} : {
        reference_changed: true, asset_id: 'look' + Math.max(0, index - 2), image_file_id: 'costume-image',
      }) } } }])) }, 'PUT')

  const url = origin + '/projects/canvas-project?tab=chapters&canvases=object-layout&draft=' + id + '&step=configure'
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('row').filter({ hasText: long }).getByRole('button', { name: '画布', exact: true }).click()
  await page.getByRole('button').filter({ has: page.getByText(draft.name, { exact: true }) }).click()
  await button('全场对象管理').waitFor()
  const matrix = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [1024, 440], [390, 844], [375, 768]]
  const problems = []
  const columns = new Set()
  const measure = async control => control.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return { x, y, width, height, font: getComputedStyle(el).fontSize,
      visible: el.contains(document.elementFromPoint(x + width / 2, y + height / 2)) }
  })
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  for (const locale of ['zh-CN', 'en-US']) for (const theme of ['gradient', 'solid']) {
    const en = locale === 'en-US'
    await page.evaluate(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await page.goto(url)
    const entry = button(en ? 'Manage all scene objects' : '全场对象管理')
    const members = page.getByRole('region', { name: en ? 'Scene members' : '场次成员' })
    for (const [width, height] of [...matrix, [768, 800], [767, 800], [683, 384]]) {
      await page.setViewportSize({ width, height })
      const key = [locale, theme, width, height].join('-')
      await entry.waitFor()
      await settle()
      const trigger = await measure(entry)
      if (!trigger.visible || trigger.height < (width < 768 ? 36 : 32)) problems.push([key, 'entry', trigger])
      await entry.press('Enter')
      await members.getByRole('article').first().waitFor()
      await settle()
      const nav = page.getByRole('navigation', { name: en ? 'Object groups' : '对象分组' })
      if (width >= 768) {
        const expand = nav.getByRole('button', { name: en ? 'Expand members' : '展开成员' })
        if (await expand.count()) await expand.first().press('Enter')
      }
      if (width >= 768) {
        const parent = nav.locator('button[aria-current=true]')
        const child = nav.getByRole('button', { name: /^(定位|Locate )/ }).first()
        const bounds = await nav.boundingBox()
        assert.ok(bounds.width >= 288 && bounds.width <= 320)
        assert.equal((await members.boundingBox()).x - bounds.x - bounds.width, 16)
        const checkRow = async (row, height, weight) => {
          assert.equal((await row.boundingBox()).height, height)
          assert.equal((await measure(row.locator('strong'))).font, '13px')
          assert.equal(await row.locator('strong').evaluate(el => getComputedStyle(el).fontWeight), weight)
          assert.equal((await measure(row.locator('small').first())).font, '12px')
        }
        await checkRow(parent, 56, '500')
        await checkRow(child, 52, '400')
        assert.equal((await parent.locator('span[aria-hidden=true]').first().boundingBox()).width, 36)
        const portrait = await nav.getByRole('img', { name: '造型0' + long }).first().boundingBox()
        assert.equal(portrait.width, 32)
        const parentBox = await parent.boundingBox()
        assert.equal(portrait.x - parentBox.x, 24)
        if (key === 'zh-CN-gradient-1920-1080') {
          assert.equal(await child.locator('strong').innerText(), '林渡')
          assert.match(await child.locator('small').innerText(), /^第 1 场/)
          const children = nav.getByRole('button', { name: /^定位/ })
          const positions = row => row.evaluate(el => [
            el.previousElementSibling, el.querySelector('strong'), el.querySelector('small'), el.nextElementSibling,
          ].map(node => node.getBoundingClientRect().x))
          for (const row of [child, children.last()]) {
            await row.scrollIntoViewIfNeeded()
            const before = await positions(row)
            await row.focus()
            await page.keyboard.press('Tab')
            await page.keyboard.press('Shift+Tab')
            assert.ok(await row.evaluate(el => {
              const style = getComputedStyle(el)
              return el.matches(':focus-visible') && parseFloat(style.outlineWidth) > 0
                && parseFloat(style.outlineOffset) <= -parseFloat(style.outlineWidth)
            }))
            await row.press('Enter')
            await row.and(page.locator('[aria-pressed=true]')).waitFor()
            await settle()
            assert.deepEqual(await positions(row), before)
            await checkRow(row, 52, '500')
            assert.ok(await row.evaluate(el => {
              const style = getComputedStyle(el.parentElement)
              return style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.boxShadow.includes('3px')
                && getComputedStyle(el).boxShadow === 'none'
            }))
            assert.equal(await parent.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
          }
          await parent.press('Enter')
          await members.getByRole('article').first().waitFor()
        }
        assert.equal((await child.boundingBox()).y - parentBox.y, 56)
        const move = nav.getByRole('button', { name: en ? 'Move to group' : '移动到分组', exact: true }).first()
        await move.focus()
        assert.ok((await measure(move)).visible)
      }
      const left = width < 768 ? button(en ? 'Switch object' : '切换对象') :
        page.getByRole('textbox', { name: en ? 'Search objects' : '搜索对象', exact: true })
      const next = button(en ? 'Next group' : '下一组')
      const counter = page.getByText(en ? 'Groups to review 0' : '待核对 0 组', { exact: true })
      const [query, progress, jump] = await Promise.all([left, counter, next].map(control => control.boundingBox()))
      assert.ok(query.x + query.width <= progress.x && progress.x + progress.width <= jump.x, key)
      assert.ok([query, progress].every(rect => Math.abs(rect.y + rect.height / 2 - jump.y - jump.height / 2) <= 2), key)
      assert.ok(jump.x + jump.width <= width && jump.height >= (width < 768 ? 36 : 28), key)
      const summary = page.getByRole('region', { name: en ? 'Group references' : '本组参考' })
      await summary.scrollIntoViewIfNeeded()
      await settle()
      await page.screenshot({ path: join(output, key + '.png'), animations: 'disabled' })
      const back = button(en ? 'Back' : '返回')
      const adopt = button(en ? 'Confirm adoption (2)' : '确认采用（2）')
      const name = page.getByRole('textbox', { name: en ? 'Canvas name' : '画布名称', exact: true })
      const steps = page.getByRole('navigation', { name: en ? 'Storyboard generation steps' : '生成分镜步骤' })
      assert.equal(await steps.count(), 1, key)
      const title = await measure(name)
      if (title.width < 72 || !title.visible) problems.push([key, 'name', title])
      assert.equal(await nav.count(), width < 768 ? 0 : 1, key)
      if (width < 768) {
        const switcher = button(en ? 'Switch object' : '切换对象')
        await switcher.press('Enter')
        const panel = page.getByRole('dialog', { name: en ? 'Switch object' : '切换对象', exact: true })
        const first = panel.getByRole('navigation').locator('button[aria-current=true]')
        await first.click({ trial: true })
        await settle()
        await page.screenshot({ path: join(output, key + '-switch.png'), animations: 'disabled' })
        const row = await measure(first)
        const expand = panel.getByRole('navigation').getByRole('button', { name: en ? /^(Expand|Collapse) members$/ : /^(展开|收起)成员$/ }).first()
        assert.ok((await expand.boundingBox()).width >= 36)
        if (!row.visible || row.height !== 56) problems.push([key, 'group', row])
        await page.keyboard.press('Escape')
        await panel.waitFor({ state: 'hidden', timeout: 2500 })
        await switcher.and(page.locator(':focus')).waitFor({ timeout: 3000 })
      }
      const source = members.getByRole('article').first().getByRole('button', { name: en ? 'View source text' : '查看原文' })
      const action = page.getByRole('checkbox', { name: en ? 'Select this group' : '全选本组' }).locator('xpath=ancestor::label')
      const batch = button(en ? 'Configure references in bulk' : '批量配置参考')
      assert.ok((await measure(batch)).visible, key)
      if (width < 768) {
        const label = page.getByText(long + '1', { exact: true }).filter({ visible: true }).first()
        assert.ok((await label.boundingBox()).width >= 64, key)
      }
      for (const [control, size, font] of [[adopt, 32, '13px'], [action, 28, '13px'], [source, 24, '12px']]) {
        const box = await measure(control)
        if ((control !== source && !box.visible) || box.height !== (width < 768 ? 36 : size) || box.font !== font)
          problems.push([key, await control.innerText(), box])
      }
      const frame = await members.boundingBox()
      const rects = await members.getByRole('article').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
      columns.add(new Set(rects.map(rect => rect.x)).size)
      assert.equal(new Set(rects.map(rect => rect.x)).size, frame.width < 600 ? 1 : frame.width < 960 ? 2 : 3)
      const overflow = await members.evaluate(el => {
        const root = el.closest('[role=dialog]')
        return [document.documentElement, root, ...root.querySelectorAll('section, nav, article, header, footer, button, [role=region]')]
          .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          .map(el => [el.tagName, el.innerText.slice(0, 20), el.scrollWidth, el.clientWidth])
      })
      if (overflow.length) problems.push([key, overflow.slice(0, 4)])
      if (height <= 440) {
        const last = members.getByRole('article').last().getByRole('button', { name: en ? 'View source text' : '查看原文' })
        const top = (await summary.boundingBox()).y
        await last.scrollIntoViewIfNeeded()
        assert.equal((await summary.boundingBox()).y, top, key)
        assert.ok((await measure(last)).visible, key)
        await last.press('Enter')
        await page.getByRole('region', { name: en ? 'Object source text' : '对象依据原文' }).waitFor()
        await last.press('Enter')
        await members.getByRole('article').first().scrollIntoViewIfNeeded()
      }
      await back.press('Enter')
      await entry.and(page.locator(':focus')).waitFor()
    }
  }
  assert.deepEqual(columns, new Set([1, 2, 3]))
  assert.deepEqual(problems, [], JSON.stringify(problems))
  await page.close()

  const touch = await device({ viewport: { width: 375, height: 768 }, hasTouch: true })
  const tap = name => touch.getByRole('button', { name, exact: true })
  await touch.goto(url)
  await tap('接管编辑').tap()
  await tap('接管编辑').waitFor({ state: 'hidden' })
  await tap('全场对象管理').tap()
  await tap('切换对象').tap()
  const picker = touch.getByRole('dialog', { name: '切换对象', exact: true })
  const search = picker.getByRole('textbox', { name: '搜索对象' })
  await search.fill('没有这位成员')
  await picker.getByText('没有匹配的对象').waitFor()
  await tap('重置筛选').tap()
  await picker.locator('button[aria-current=true]').tap()
  await picker.waitFor({ state: 'hidden' })
  const second = touch.getByRole('article').nth(1).getByRole('checkbox')
  await second.tap()
  await tap('确认采用（3）').waitFor()
  const trigger = touch.getByRole('article').first().getByRole('button').filter({ has: touch.getByRole('img', { name: '造型0' + long }) })
  await trigger.tap()
  await touch.getByText('第 1 场 · 0 · ' + long + ' · 林渡', { exact: false }).waitFor()
  await touch.screenshot({ path: join(output, 'touch-preview.png'), animations: 'disabled' })
  await touch.getByRole('button', { name: 'right', exact: true }).first().tap()
  await touch.getByText('第 3 场 · 2 · ' + long + ' · ' + long + '2', { exact: false }).waitFor()
  await touch.getByRole('button', { name: 'close', exact: true }).last().tap()
  await trigger.and(touch.locator(':focus')).waitFor()
  await touch.screenshot({ path: join(output, 'touch-selected.png'), animations: 'disabled' })
  await tap('+9').tap()
  await tap('2 场').tap()
  const target = tap('第 3 场 · 2 · ' + long)
  await target.click({ trial: true })
  const location = await measure(target)
  assert.ok(location.visible && location.x >= 0 && location.x + location.width <= 375)
  await target.tap()
  await touch.getByRole('article').nth(2).and(touch.locator(':focus')).waitFor()
  await tap('确认采用（3）').waitFor()
  await target.waitFor({ state: 'hidden' })
  await touch.setViewportSize({ width: 1280, height: 900 })
  const selectGroup = touch.getByRole('checkbox', { name: '全选本组' }).locator('xpath=ancestor::label')
  assert.ok((await selectGroup.boundingBox()).height >= 36)
  await tap('确认采用（3）').waitFor()
  const tree = touch.getByRole('navigation', { name: '对象分组' })
  const expand = tree.getByRole('button', { name: '展开成员' })
  if (await expand.count()) await expand.first().tap()
  await tree.getByRole('button', { name: /^定位/ }).first().tap()
  await touch.setViewportSize({ width: 683, height: 384 })
  const locate = tap('定位依据')
  await locate.tap()
  await touch.getByRole('region', { name: '本场原文' }).getByRole('mark').waitFor()
  await tap('确认采用（3）').waitFor()
  await tap('返回').tap()
  await tap('全场对象管理').and(touch.locator(':focus')).waitFor()
} finally { await cleanup() }
