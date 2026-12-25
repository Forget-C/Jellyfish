import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'

/** 在智能创建抽屉提交一批，按任务核对归档原件，并从指定批次选择。 */
export function appearanceSelection({ page, api, studio, send, button }) {
  const submit = async (text, angles) => {
    await page.getByRole('textbox', { name: '外貌要求' }).fill(text)
    for (const [index, angle] of angles.entries()) {
      if (index) await button('增加一张').click()
      if (angle) {
        await page.getByRole('combobox', { name: '视角 ' + (index + 1) }).click()
        await page.locator('.ant-select-item-option:visible').getByText(angle, { exact: true }).click()
      }
    }
    const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await button('生成候选').click()
    const response = await pending
    assert.equal(response.status(), 201, await response.text())
    const { data } = await response.json()
    const photos = []
    for (const task of data.task_ids) {
      await status(task).getByText('已归档，待采用').waitFor({ timeout: 15000 })
      const { outputs } = await send(api + '/api/v1/film/tasks/' + task + '/result')
      const file = outputs[0].file_id
      const original = await page.request.get(studio + '/files/' + file + '/download')
      assert.equal(original.status(), 200)
      recordEvidence({ task, file, width: (await original.body()).readUInt32BE(16) })
      photos.push({ task, file })
    }
    return photos
  }
  const status = task => page.getByRole('status').filter({ hasText: task })
  const choose = async (number, photo) => {
    const batch = page.getByRole('button', { name: new RegExp('^第 ' + number + ' 批') })
    if (await batch.isEnabled()) await batch.click()
    await status(photo.task).getByRole('button', { name: '选用这张图片' }).click({ timeout: 5000 })
    await button('确认创建演员').waitFor()
  }
  return { submit, status, choose }
}
