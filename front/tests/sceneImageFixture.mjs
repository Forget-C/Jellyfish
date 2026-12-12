import { setTimeout as delay } from 'node:timers/promises'
import { prepareMediaScene } from './sceneMediaFixture.mjs'

export async function prepareImageScene(request, studio, project, origin, chapter, text, selected) {
  const poll = async (read, ready, message) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const result = await read()
      if (ready(result)) return result
      await delay(100)
    }
    throw new Error(message)
  }
  const fixture = await prepareMediaScene(request, poll, studio + '/projects/' + project + '/directing/chapters/' + chapter,
    origin + '/projects/' + project, chapter, text)
  const resourceImages = studio + '/entities/character/object-browser-character/images'
  const referenceImage = (await request(resourceImages)).items[0]
  await request(resourceImages + '/' + referenceImage.id, 'PATCH', { is_primary: true })
  const prepared = await request(fixture.scene + '/objects')
  const object = prepared.objects.find(item => item.excerpt === selected)
  await request(fixture.scene + '/objects/' + object.id, 'PUT', {
    expected_revision: prepared.revision, asset_id: 'object-browser-character',
  })
  return fixture
}
