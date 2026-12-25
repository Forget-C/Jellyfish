import assert from 'node:assert/strict'
import { sizes, matrix } from './chapterOutlineLayouts.mjs'

async function layouts(device, url, stage, run) {
  await matrix(device, url, async (page, button, activate, theme, language) => {
    page.setDefaultTimeout(6000)
    assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
    const english = language === 'en-US'
    for (const [width, height] of sizes) {
      const key = [stage, width, height, theme, language].join('-')
      process.stdout.write(`CHECK ${key}\n`)
      await page.setViewportSize({ width, height })
      const use = async control => {
        await control.click({ trial: true })
        if (width === 1440) await control.click()
        else await activate(control)
      }
      await run({ page, button, use, english })
      process.stdout.write(`PASS ${key}\n`)
    }
  })
}

async function passage(page, control, use, source) {
  await use(control)
  const modal = page.getByRole('dialog', { name: /章内原句|Chapter passage/ })
  await modal.locator('mark').waitFor()
  assert.ok((await modal.getByRole('article').innerText()).includes(source))
  await use(modal.getByRole('button', { name: /返回原条目|Back to entry/ }))
  await modal.waitFor({ state: 'hidden' })
  assert.ok(await control.evaluate(node => document.activeElement === node))
}

export async function reviewLayouts(device, url, owner, raw, other) {
  const locate = /定位章内原句|Find passage in chapter/
  await layouts(device, url + '?tab=chapters', other ? 'counter' : 'review', async ({ page, button, use, english }) => {
    await use(button(/车间 · (编辑章节|Edit chapter)/))
    await use(button(/^(故事理解|Story understanding)$/))
    await use(button(/查看差异|View changes/))
    const check = async () => {
      if (other) {
        await page.getByText(/同范围实质反证|Material counterevidence/).first().waitFor()
        await page.getByText(/陈叔的独有财产清单/).first().waitFor()
        await use(page.getByText(/区分变化与反证|Distinguish changes/))
        await page.getByText(/剧情变化|Story change/).first().waitFor()
      } else {
        await passage(page, button(locate).first(), use, raw)
        await use(button(/^(采用关系|Adopt relationship)$/))
        const confirm = page.getByRole('dialog', { name: /采用关系|Adopt relationship/ })
        await confirm.getByRole('textbox').fill('只确认物主')
        assert.match(await confirm.innerText(), /工程师.*眼镜/s)
        await confirm.getByRole('button', { name: /确认决定|Confirm decision/ }).click({ trial: true })
        await page.keyboard.press('Escape')
        await confirm.waitFor({ state: 'hidden' })
      }
    }
    await check()
    await page.goto(url + '?tab=story')
    await use(button(english ? 'Chapter suggestions' : '章节建议'))
    await check()
    await page.getByRole('dialog', { name: /项目资料核对|Review project materials/ }).locator('.ant-modal-close').click()
    await use(button(/^(项目大纲|Project outline)$/))
    const dialog = page.getByRole('dialog', { name: /项目大纲|Project outline/ })
    const filter = dialog.getByLabel(/按项目身份筛选|Filter by project identity/)
    if (other) {
      await filter.selectOption(other.id)
      const matches = filter.locator('option').filter({ hasText: '工程师' })
      assert.equal(await matches.count(), 2)
      assert.match(await filter.locator('option:checked').innerText(), /同名外部顾问/)
      await dialog.getByText(/没有符合条件的剧情|No matching plot events/).waitFor()
      await filter.selectOption(owner)
      await dialog.getByText('站在车间外', { exact: true }).waitFor()
    } else {
      await filter.selectOption(owner)
      const search = dialog.getByRole('textbox', { name: /搜索章节|Search chapters/ })
      await search.fill('车间')
      const row = dialog.getByRole('article').first()
      await use(row.getByText('站在车间外', { exact: true }))
      await passage(page, row.getByRole('button', { name: locate }).first(), use, raw)
      assert.equal(await filter.inputValue(), owner)
      assert.equal(await search.inputValue(), '车间')
    }
    await page.goto(url + '?tab=chapters')
  })
}

export async function batchLayouts(device, url) {
  await layouts(device, url + '?tab=story', 'batch', async ({ page, button, use, english }) => {
    await use(button(/^(旧章影响|Affected chapters)$/))
    const panel = page.getByRole('dialog', { name: /旧章影响|Affected chapters/ })
    await panel.getByText(/同名 · (等待执行|Queued)/).waitFor()
    await panel.getByText(/见面 · (等待执行|Queued)/).waitFor()
    const choice = panel.getByRole('checkbox', { name: /见面.*林渡/ })
    await choice.check()
    assert.equal(await panel.getByRole('checkbox', { name: /同名.*林渡/ }).isChecked(), false)
    await use(button(/^(确认范围|Confirm scope)$/))
    await use(button(english ? 'Stop batch' : '停止整批'))
    await panel.getByText(/见面 · (已暂停|Paused)/).waitFor()
    await use(button(english ? 'Resume batch' : '继续整批'))
    await panel.getByText(/见面 · (等待执行|Queued)/).waitFor()
    await page.reload()
  })
}
