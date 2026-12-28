// 各旅程共享 40 组，保留各自的记录键格式、键盘和触屏操作。
const sizes = [[683, 384], [1440, 900], [375, 768], [390, 844], [767, 800], [768, 800],
  [1024, 440], [1024, 768], [1366, 768], [1920, 1080]]

export const personLayouts = sizes.flatMap(([width, height]) =>
  ['mist', 'solid'].flatMap(theme => ['en-US', 'zh-CN'].map(language => ({
    width, height, language, theme, key: [width + 'x' + height, language, theme].join('-'),
  }))))

// 从当前焦点出发。定位器只观察，不能用强制聚焦掩盖不可达的控件。
export async function tabTo(page, item) {
  await item.waitFor()
  const tab = await item.evaluate(node => node.getAttribute('role') === 'tab')
  for (let step = 0; step < 100; step++) {
    if (await item.evaluate(node => node === document.activeElement)) return
    const inTabs = tab && await item.evaluate(node => node.closest('[role=tablist]')?.contains(document.activeElement))
    await page.keyboard.press(inTabs ? 'ArrowRight' : 'Tab')
  }
  throw new Error('键盘无法到达 ' + item)
}
