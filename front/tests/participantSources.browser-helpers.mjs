import assert from 'node:assert/strict'

export async function addParticipantSources(page, studio, project, id, document) {
  const files = []
  for (const color of ['red', 'blue']) {
    const png = await page.evaluate(value => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 300, 150)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const buffer = Buffer.from(png, 'base64')
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: color + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    files.push({ file_id, buffer })
    const card_id = color + '-image'
    const source = { canvas_id: id, card_id, port_id: 'image', position: 0 }
    document.cards.push({ id: card_id, type: 'content.image', file_id },
      { id: color, type: 'reference.costume', name: color, angle: '正面', image_binding: { file_id, source } })
    document.edges.push({ id: color, source_card: card_id, source_port: 'image', target_card: color, target_port: 'image_source' })
    document.input_order[color] = { image_source: [color] }
  }
  return files
}
