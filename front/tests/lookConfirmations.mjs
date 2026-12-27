/** 普通场景从公开读取结果构造原值。竞争和重放场景由调用者显式保留旧值。 */
export async function assignActor(send, role, actor_id) {
  const { default_actor_id } = await send(role)
  return send(role + '/default-actor', { actor_id, expected_actor_id: default_actor_id }, 'PUT')
}

async function lookChanges(send, url, changes) {
  const split = url.lastIndexOf('/')
  const current = (await send(url.slice(0, split))).find(row => row.id === url.slice(split + 1))
  return { ...changes, expected: Object.fromEntries(Object.keys(changes).map(key => [key, current[key]])) }
}

export async function editLook(send, url, changes) {
  return send(url, await lookChanges(send, url, changes), 'PATCH')
}

export async function selectImage(send, url, id, choice) {
  const split = url.lastIndexOf('/')
  const { images } = (await send(url.slice(0, split))).find(row => row.id === url.slice(split + 1))
  const angle = images.find(image => image.id === id).view_angle
  const previous = images.find(image => choice === 'primary'
    ? image.is_primary : image.is_view_default && image.view_angle === angle)
  return send(url + '/images/' + id + '/selection/' + choice, {
    expected_angle: angle, expected_image_id: previous?.id ?? null,
  }, 'PUT')
}
