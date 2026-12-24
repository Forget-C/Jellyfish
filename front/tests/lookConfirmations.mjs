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
