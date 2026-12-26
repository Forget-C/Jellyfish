import assert from 'node:assert/strict'

/** 每个场景单独保留合成原件，供其核对提供方实际收到的图片。 */
export function actorPhotos(page, studio, send) {
  const bytes = new Map()
  const actors = studio + '/entities/actor'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const photo = async (actor, color, view_angle) => {
    const file = await picture(actor.name, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    return send(actors + '/' + actor.id + '/images', { file_id, view_angle })
  }
  return { bytes, picture, photo }
}
