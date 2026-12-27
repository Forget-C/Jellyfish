import type { ShotDesign } from '../../../../services/generated'

/** 只读本镜当前正式文字。采用依据仅供核对，不能用来补回失效来源。 */
export function expandPrompt(text: string, designs: ShotDesign[]) {
  const sources = new Map<string, string>()
  for (const item of designs) {
    if (item.status === 'elsewhere' || item.status === 'production' || item.status === 'conflict') continue
    const value = item.status === 'exception' ? !item.changed && item.note : item.content.text
    if (typeof value === 'string' && value.trim()) sources.set(item.source, value)
  }
  const uses: string[] = []
  const expanded = text.replace(/\{\{设计:([^{}\n]*)\}\}/gu, (marker, source: string) => {
    uses.push(source)
    return sources.get(source) ?? marker
  })
  // 仅整行相同才允许确认移除，保留同源多处引用和有意强调。
  const values = new Set(uses.map(source => sources.get(source)))
  const lines = text.split('\n')
  const duplicate = lines.findIndex(line => values.has(line.trim()))
  return { expanded, uses, sources, duplicate, lines }
}
