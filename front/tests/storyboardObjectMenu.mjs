export const objectMenu = page => page.getByRole('region', { name: '对象参考', exact: true })
  .getByRole('button', { name: '更多操作', exact: true })

export async function reviewReferences(page) {
  await objectMenu(page).click()
  await page.getByRole('menuitem', { name: '核对身份与参考', exact: true }).click()
}

export async function selectObjectGroup(page, name, firstScene) {
  let group = page.getByRole('navigation', { name: '对象分组' }).locator('button[aria-current]')
    .filter({ has: page.getByText(name, { exact: true }) })
  if (firstScene) group = group.filter({ hasText: '首见第 ' + firstScene + ' 场' })
  await group.click()
}

export async function chooseMemberReference(page, member, name) {
  const card = page.getByRole('article', { name: member, exact: true })
  await card.or(page.getByRole('region', { name: '对象详情' }))
    .getByRole('button', { name: /^(重新)?选用(资源|参考)?$/ }).click()
  const picker = page.getByRole('dialog', { name: '选用项目资源' })
  const quick = page.getByRole('dialog', { name: '本组参考' })
  await quick.or(picker).waitFor()
  if (await quick.isVisible()) await quick.getByRole('button', { name: '选用其他资源' }).click()
  await picker.getByRole('button', { name: '选择' + name, exact: true }).click()
  await picker.getByRole('button', { name: '确认选用' }).click()
  await picker.waitFor({ state: 'hidden' })
}

// 让真实写入先完成，仅在浏览器收到回执前模拟网关超时。
export async function timeoutAfterWrite(page, endpoint) {
  const url = '**/' + endpoint + '?*'
  let sent = false
  await page.route(url, async route => {
    if (sent || route.request().method() === 'GET') return route.continue()
    sent = true
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    await route.fulfill({ status: 408, json: { detail: '写入回执超时' } })
  })
}
