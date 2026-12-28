// 各旅程共享 40 组，保留各自的记录键格式、键盘和触屏操作。
const sizes = [[683, 384], [1440, 900], [375, 768], [390, 844], [767, 800], [768, 800],
  [1024, 440], [1024, 768], [1366, 768], [1920, 1080]]

export const personLayouts = sizes.flatMap(([width, height]) =>
  ['mist', 'solid'].flatMap(theme => ['en-US', 'zh-CN'].map(language => ({
    width, height, language, theme, key: [width + 'x' + height, language, theme].join('-'),
  }))))
