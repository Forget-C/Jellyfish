export const purposes = {
  start_frame: '起始图', end_frame: '结束图', key_frame: '关键画面', image: '独立图片',
  external: '外部制作', black: '黑场', audio: '纯声音', post: '后期说明',
}

export const imagePurpose = (purpose: string) => ['start_frame', 'end_frame', 'key_frame', 'image'].includes(purpose)
