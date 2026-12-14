export const objectMenu = page => page.getByRole('region', { name: '对象参考', exact: true })
  .getByRole('button', { name: '更多操作', exact: true })

export async function reviewReferences(page) {
  await objectMenu(page).click()
  await page.getByRole('menuitem', { name: '核对身份与参考', exact: true }).click()
}

export async function selectObjectGroup(page, name, firstScene) {
  let group = page.getByRole('navigation', { name: '对象分组' }).getByRole('button')
    .filter({ has: page.getByText(name, { exact: true }) })
  if (firstScene) group = group.filter({ hasText: '首见第 ' + firstScene + ' 场' })
  await group.click()
}
