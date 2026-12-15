import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-note-conflict-', port: 5513, apiPort: 9513, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const response = await page.request.post(studio + '/chapters', { data: {
    id: 'station', project_id: 'canvas-project', index: 0, title: '工位',
    raw_text: '带走终端。关机。终端留在工位。末镜黑屏。下集阿旧出场。桌布待定。',
  } })
  assert.ok(response.ok(), await response.text())
  const read = async () => {
    const id = new URL(page.url()).searchParams.get('draft')
    const res = await page.request.get(studio + '/chapters/station/storyboard-drafts/' + id + '?project_id=canvas-project')
    assert.ok(res.ok(), await res.text())
    return (await res.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await button('智能划分').click()
  await button('放弃候选').waitFor({ timeout: 9000 })
  await button('确认划分').click()
  await button('查看场次 · 离开').waitFor()
  await button('原文与解释').click()
  const initial = await read()
  assert.deepEqual(initial.shooting_notes.map(note => [note.text, note.choice, note.scene_ids]), [
    ['终端留在工位', 'review', [initial.scenes[0].id]], ['末镜黑屏', 'adopt', [initial.scenes[1].id]],
    ['桌布待定', 'review', undefined],
  ])
  const conflict = page.getByRole('article').filter({ hasText: '正文冲突' })
  for (const text of ['带走终端', '终端留在工位。', '离开']) await conflict.getByText(text).first().waitFor()
  await button('提炼解释').click()
  for (const name of [/终端留在工位/, /末镜黑屏/, /桌布待定/]) await page.getByRole('checkbox', { name }).check()
  await button('开始提炼').click()
  await page.getByText('没有新增解释', { exact: true }).waitFor({ timeout: 9000 })
  await page.reload()
  await conflict.getByRole('button', { name: '编辑解释' }).click()
  await button('采用解释').click()
  await button('保存共享解释').click()
  await conflict.getByRole('button', { name: '编辑解释' }).waitFor()
  assert.equal((await read()).shooting_notes[0].choice, 'adopt')
} finally {
  await cleanup()
}
