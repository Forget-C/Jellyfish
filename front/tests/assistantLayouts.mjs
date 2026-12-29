import assert from 'node:assert/strict'

const viewports = [
  [1440, 900], [767, 800], [768, 800], [390, 844], [1920, 1080],
  [1366, 768], [1024, 768], [1024, 440], [375, 768], [683, 384],
]

// 每格独立浏览器上下文，共用同一组未解决的摄影冲突和已完成的候选任务。
export async function assistantLayouts({ device, here, canvasId, candidate, plan, proposed }) {
  const failures = []
  for (const [width, height] of viewports) {
    for (const language of ['zh-CN', 'en-US']) for (const theme of ['solid', 'mist']) {
      const key = [width, height, language, theme].join('-')
      const touch = width < 768
      const tab = await device({ viewport: { width, height }, hasTouch: touch })
      tab.setDefaultTimeout(5000)
      const use = item => touch ? item.tap() : item.click()
      const t = (zh, en) => language === 'en-US' ? en : zh
      const button = name => tab.getByRole('button', { name, exact: true })
      const press = (zh, en) => use(button(t(zh, en)))
      const steps = []
      try {
        await tab.addInitScript(({ language, theme }) => {
          localStorage.setItem('jellyfish_language', language)
          localStorage.setItem('jellyfish_appearance', theme)
        }, { language, theme })
        await tab.goto(here)
        const editing = tab.getByText(/本窗口正在编辑|Editing in this window/).first()
        const takeover = button(t('接管方案', 'Take over editing'))
        await editing.or(takeover).first().waitFor()
        if (await takeover.isVisible()) {
          await use(takeover)
          steps.push('takeover')
        }
        await editing.waitFor()
        assert.equal(await tab.locator('.app-shell').getAttribute('data-appearance'), theme)
        await press('编辑摄影方向', 'Edit cinematography')
        const scene = tab.getByLabel(t('摄影场次', 'Scene for cinematography'))
        await scene.selectOption('s1')
        await press('打开方案助手', 'Open plan assistant')
        await tab.getByText('第一场也可沿用。').first().waitFor()
        await press('收起方案助手', 'Close plan assistant')
        steps.push('plan')
        const delivery = tab.getByLabel(t('拟交付第 2 场', 'Plan to deliver scene 2'))
        if (!await delivery.isChecked()) await use(delivery)
        await use(tab.getByRole('button', { name: /打开对应镜头|Open matching shot/ }).first())
        await tab.waitForURL('**/canvases/' + canvasId + '*')
        const details = tab.locator('.wb-details:visible')
        await details.getByText(/手持仰拍门楣/).first().waitFor()
        await use(details.getByRole('button', { name: /^(关闭详情|Close details)$/ }))
        await details.waitFor({ state: 'hidden' })
        await press('打开画布助手', 'Open canvas assistant')
        await tab.getByText('第一场也可沿用。').first().waitFor()
        steps.push('paired')
        const input = tab.getByRole('textbox', { name: t('给画布助手发消息', 'Message the canvas assistant') })
        const draft = '保留门框的构图和摄影方向，逐项核对场次。'.repeat(40)
        await use(input)
        await tab.keyboard.insertText(draft)
        await input.press('End')
        if (width === 768) {
          await input.press('Tab')
          await tab.keyboard.press('Shift+Tab')
          assert.equal(await input.evaluate(node => node === document.activeElement), true)
          steps.push('keyboard')
        }
        assert.equal(await input.inputValue(), draft)
        steps.push('input')
        await press('关闭画布助手', 'Close canvas assistant')
        await press('返回拍摄准备', 'Back to shooting preparation')
        await editing.waitFor()
        assert.ok(await delivery.isChecked())
        const compared = response => {
          const path = new URL(response.url()).pathname
          if (path.endsWith('/' + canvasId) || path.endsWith('/' + plan.id)) {
            console.log(key, 'compare', path, response.status())
          }
        }
        tab.on('response', compared)
        await press('查看设计差异', 'Compare designs')
        await tab.getByLabel(t('筛选专业', 'Filter by department')).selectOption('camera')
        tab.off('response', compared)
        const label = t('冲突取舍', 'Resolve conflict')
        const camera = tab.getByLabel(t('设计差异', 'Design comparison'), { exact: true })
          .locator('details').filter({ has: tab.getByLabel(label) })
        const choice = camera.getByLabel(label)
        await choice.selectOption('keep')
        for (const text of ['平视', '手持仰拍门楣', proposed]) assert.ok((await camera.innerText()).includes(text))
        await choice.selectOption('')
        assert.equal(await choice.inputValue(), '')
        steps.push('deferred')
        await press('收起设计差异', 'Hide design comparison')
        await press('返回画布列表', 'Back to canvas list')
        await press('返回', 'Back')
        await press('任务中心', 'Task center')
        await use(tab.getByRole('dialog', { name: t('任务中心', 'Task center') }).getByRole('button', { name: /历\s*史|History/ }))
        const history = tab.getByRole('dialog', { name: t('任务历史', 'Task history') })
        await use(history.getByRole('row').filter({ hasText: plan.name }).getByText(t('查看', 'View'), { exact: true }))
        const receipt = tab.locator(':focus').filter({ hasText: candidate.id.slice(0, 8) })
        assert.ok((await receipt.innerText()).includes(plan.name))
        steps.push('receipt')
        const result = tab.locator('p').filter({ hasText: candidate.id })
        assert.match(await result.innerText(), /中景从远端客观观察/)
        await use(result.getByRole('button', { name: /定位摄影|Go to Camera/ }))
        assert.equal(await scene.inputValue(), 's0')
        steps.push('located')
        await scene.selectOption('s1')
        assert.equal(await tab.getByLabel(t('本场摄影方向', 'Cinematography for this scene'), { exact: true }).inputValue(), proposed)
        steps.push('returned')
        await press('返回画布列表', 'Back to canvas list')
        await tab.getByRole('link', { name: plan.name, exact: true }).first().waitFor()
      } catch (error) {
        console.error(key, tab.url(), error.message)
        failures.push(key)
      } finally {
        console.log(key, touch ? 'touch' : 'mouse', steps.join(','))
        await tab.context().close()
      }
    }
  }
  assert.deepEqual(failures, [])
}
