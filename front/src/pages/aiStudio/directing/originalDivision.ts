import type { DraftScene, SourceClassification, SourceNote } from '../../../services/generated'

const categories = {
  背景设定: 'background', 拍摄要求: 'shooting', 连续性说明: 'continuity', 跨集说明: 'cross_episode',
  待定事项: 'pending', 文档信息: 'production', 剧本结构: 'production',
} as const

/** 仅用本版原文中已核实的场号划分。镜号不创建场次，未归属的前言留给覆盖检查。 */
export function originalDivision(text: string, classifications: SourceClassification[]) {
  const chars = Array.from(text)
  const rows = (classifications.length ? classifications : scriptLabels(text)).filter(row => !row.needs_review && row.start >= 0 && row.end <= chars.length
    && row.start < row.end && chars.slice(row.start, row.end).join('') === row.excerpt)
    .sort((a, b) => a.start - b.start)
  const notes: SourceNote[] = []
  for (const row of rows) {
    if (row.category === '剧情正文' || (row.category === '剧本结构' && row.marker !== '场数统计')) continue
    notes.push({ id: crypto.randomUUID(), span: { start: row.start, end: row.end }, category: categories[row.category] })
  }
  const markers = rows.filter(row => (row.marker === '场号' || row.marker === '镜号')
    && !row.exclude?.includes('场次划分') && !notes.some(({ span }) => span.start <= row.start && span.end >= row.end))
  const heads = markers.filter(row => row.marker === '场号')
  const scenes: DraftScene[] = []
  for (const [i, head] of heads.entries()) {
    let end = heads[i + 1]?.start ?? chars.length
    // 独立的尾注不属于上一场，场内拍摄要求仍可同时定位。
    for (let j = notes.length - 1; j >= 0; j--) {
      const { span } = notes[j]
      if (span.start < head.end) break
      if (span.end <= end && !chars.slice(span.end, end).join('').trim()) end = span.start
    }
    while (end > head.end && !chars[end - 1].trim()) end--
    if (end <= head.end || head.excerpt.length > 255) return { scenes: [], notes: [], markers }
    scenes.push({ id: crypto.randomUUID(), title: head.excerpt, span: { start: head.start, end } })
  }
  return { scenes, notes, markers }
}

/** 未分析原文只认独立行首的场号和说明标题，镜号须有明确分隔符。 */
function scriptLabels(text: string) {
  const labels: SourceClassification[] = []
  let offset = 0
  for (const line of text.split('\n')) {
    const add = (excerpt: string, index: number, category: SourceClassification['category'], marker?: SourceClassification['marker']) => {
      const start = offset + Array.from(line.slice(0, index)).length
      labels.push({ id: String(start), start, end: start + Array.from(excerpt).length, excerpt, category, marker })
    }
    const content = line.trim()
    const note = /^(场记(?:衔接说明)?|连续性说明|跨集说明|拍摄要求|背景设定|待定事项|文档信息)[：:]/.exec(content)
    if (note) {
      add(content, line.indexOf(content), note[1].startsWith('场记') ? '连续性说明' : note[1] as SourceClassification['category'])
    } else {
      const head = /^(?:第[零〇一二三四五六七八九十百千0-9]+场|场[0-9]+[A-Za-z]?)(?=[\s｜|：:、.。-]|$)/.exec(content)
      if (head) add(head[0], line.indexOf(content), '剧本结构', '场号')
      for (const shot of line.matchAll(/(?:^|[\s。！？，｜|：:])((?:镜(?:头)?\d+[A-Za-z]?|第\d+镜))(?=[\s｜|：:、.。-]|$)/g)) {
        add(shot[1], shot.index! + shot[0].length - shot[1].length, '剧本结构', '镜号')
      }
    }
    offset += Array.from(line).length + 1
  }
  return labels
}
