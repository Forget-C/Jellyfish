import assert from 'node:assert/strict'

/** 已知真实任务、原件及成员归属也不能借用其他人的私有任务补图。 */
export async function deniedCandidateAdoption(page, asset, project_id, task_id, file_id) {
  const response = await page.request.post(asset + '/candidate-photos', { data: {
    request_id: crypto.randomUUID(), project_id,
    images: [{ task_id, file_id, ordinal: 0, view_angle: 'FRONT' }],
  } })
  assert.ok([403, 404, 409].includes(response.status()), await response.text())
  return response.status()
}
