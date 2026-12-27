import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

// 旧划分只支持从已保存的草稿恢复。每次走公开接口创建独立版本。
export async function restoreDivision(page, studio, chapter, { parts = [], notes = [] } = {}) {
  const endpoint = studio + '/chapters/' + chapter
  const response = await page.request.get(endpoint)
  assert.ok(response.ok(), await response.text())
  const { raw_text: raw, project_id: project } = (await response.json()).data
  let offset = 0
  const locate = text => {
    const value = text.trim()
    const from = raw.indexOf(value, offset)
    assert.ok(value && from >= 0, value)
    offset = from + value.length
    const start = [...raw.slice(0, from)].length
    return { start, end: start + [...value].length }
  }
  const scenes = parts.map((part, i) => ({ id: 's' + i, title: '场次 ' + (i + 1), span: locate(part) }))
  offset = 0
  const source_notes = notes.map(([category, text], i) => ({ id: 'n' + i, category, span: locate(text) }))
  const id = crypto.randomUUID()
  const saved = await page.request.put(endpoint + '/storyboard-drafts/' + id + '?project_id=' + project, {
    data: { revision: 0, stage: 'division', scenes, source_notes,
      source_version: createHash('sha256').update(raw).digest('hex') },
  })
  assert.ok(saved.ok(), await saved.text())
  const url = new URL(page.url())
  url.searchParams.set('canvases', chapter)
  url.searchParams.set('draft', id)
  url.searchParams.delete('step')
  await page.goto(url.href)
  await page.getByLabel('画布名称', { exact: true }).waitFor()
}
