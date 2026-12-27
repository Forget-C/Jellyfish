import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-local-repair-', port: 5431, apiPort: 9431,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  for (const [independent, exhausted] of [[false, false], [true, false], [true, true]]) {
    const title = exhausted ? '额度耗尽保留草稿' : independent ? '保留其他镜头的问题' : '放弃产生新问题的修正'
    const path = chapters + '/planning/storyboard-drafts/' + crypto.randomUUID()
    const query = '?project_id=canvas-project'
    const read = () => send(path + query)
    const gaze = '甲组。老年的林渡站在镜前。走吧！走吧！'
    const reflection = '镜中却映出少年时期的自己。'
    const together = '两人同时抬手。走吧！'
    const raw = gaze + reflection + together
    const llm = api + '/api/v1/llm/model-settings'
    await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
      default_video_model_id: 'story-video-model' }, 'PUT')
    if (!independent) await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
    await send(path + query, { revision: 0, stage: 'configure', name: title,
      source_version: createHash('sha256').update(raw).digest('hex'),
      scenes: [{ id: 's0', title: '镜前', span: { start: 0, end: raw.length } }] }, 'PUT')

    const conflict = { kind: 'conflict', shot_ids: ['mirror'], requirements: '拍摄要求固定机位', suggestion: '固定机位',
      repair_targets: [{ shot_id: 'mirror', field_id: 'visible_result' }] }
    const newIssue = { kind: 'conflict', shot_ids: ['reflection'], requirements: '切近导致画面缺失', suggestion: '保留全景' }
    const descriptions = ['林渡站在镜前', '倒影里是少年', '两人同时抬手']
    const advice = { ...conflict, kind: 'suggestion', requirements: '可再弱化反光', repair_targets: [] }
    await send(controls, { storyboard_repair_release: true, local_review: {
      deplete: exhausted ? { input_tokens: 100, output_tokens: 65536, total_tokens: 65636 } : null,
      initial: independent ? [conflict, newIssue] : [conflict], recheck: independent ? [advice] : [newIssue],
    },
      group_shots: { [raw]: ['mirror', 'reflection', 'hands'].map((id, i) => ({
        id, excerpt: [gaze, reflection, together][i], estimated_seconds: 5,
        visible_result: { state: 'proposal', text: descriptions[i] },
      })) } })
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText(title).click()
    await button('生成本场分镜').click()
    if (exhausted) {
      await button('查看本场限额').click()
      const scope = page.getByRole('dialog', { name: '本场达到限额' })
      assert.match(await scope.innerText(), /拍摄要求固定机位/)
      assert.match(await scope.innerText(), /重试不会增加额度/)
      assert.equal(await scope.getByRole('button', { name: '追加额度并继续' }).count(), 0)
      const stopped = (await read()).runs[0]
      const prior = await send(controls)
      await scope.getByRole('button', { name: '结束本次处理' }).click()
      await page.reload()
      await button('查看本场限额').waitFor()
      if (process.argv.includes('--layouts')) await checkLimitLayouts(page)
      assert.equal((await read()).runs[0].task_id, stopped.task_id)
      assert.equal((await send(controls)).storyboard_repair_calls, prior.storyboard_repair_calls)
      continue
    }
    for (let i = 0; i < 100; i++) {
      const run = (await read()).runs[0]
      if (run && !['pending', 'running', 'queued'].includes(run.status)) break
      await page.waitForTimeout(200)
    }
    await page.reload()
    const [run] = (await read()).runs
    const stats = await send(controls)
    assert.equal(run.status, 'succeeded', JSON.stringify(run))
    assert.equal(stats.storyboard_repair_calls, independent ? 2 : 1, JSON.stringify(run))
    assert.deepEqual(stats.local_checks.slice(-2), [[], ['mirror', 'reflection']])
    assert.deepEqual(run.descriptions, independent ? ['保持原地，固定机位切近', ...descriptions.slice(1)] : descriptions)
    assert.deepEqual(run.issues.map(i => i.requirements), independent ? [newIssue.requirements, '可再弱化反光'] : [conflict.requirements])
    assert.deepEqual(stats.media_calls, [])
  }
} finally { await cleanup() }

// Reopen the same exhausted scene. Reading the limit must never submit another repair.
async function checkLimitLayouts(page) {
  const sizes = [[375, 768], [683, 384], [768, 800], [1024, 440], [390, 844],
    [767, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080]]
  for (const language of ['zh-CN', 'en-US']) {
    const t = (zh, en) => language === 'zh-CN' ? zh : en
    for (const theme of ['solid', 'mist']) {
      await page.evaluate(({ language, theme }) => {
        localStorage.setItem('jellyfish_language', language)
        localStorage.setItem('jellyfish_appearance', theme)
      }, { language, theme })
      await page.reload()
      await page.locator(`.app-shell[data-appearance="${theme}"]`).waitFor()
      const open = page.getByRole('button', { name: t('查看本场限额', 'View scene limit'), exact: true })
      const dialog = page.getByRole('dialog', { name: t('本场达到限额', 'Scene limit reached') })
      const close = dialog.getByRole('button', { name: t('结束本次处理', 'End this run') })
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        await open.click({ trial: true })
        await open.press('Enter')
        await close.waitFor()
        assert.equal(await dialog.getByRole('button', { name: t('追加额度并继续', 'Extend budget and continue') }).count(), 0)
        const limit = dialog.getByText(/重试不会增加额度|Retrying does not raise these limits/)
        for (const target of [dialog.getByText('拍摄要求固定机位', { exact: true }), limit, close]) {
          await target.scrollIntoViewIfNeeded()
          assert.ok(await target.evaluate(node => {
            const rect = node.getBoundingClientRect()
            return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight &&
              node.scrollWidth <= node.clientWidth + 1 &&
              node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
          }), [width, height, language, theme, target].join(' '))
        }
        await close.press('Enter')
        await dialog.waitFor({ state: 'hidden' })
        console.log('Limit', width, height, language, theme)
      }
    }
  }
}
