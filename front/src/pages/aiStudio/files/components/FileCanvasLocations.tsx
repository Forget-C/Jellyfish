import type { FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { reasonLabels } from '../../generationCanvas/CanvasFileUsages'

/** 仅列有权查阅的位置，画布内的数量不能用于判断全局闲置。 */
export function FileCanvasLocations({ detail }: { detail: FileDetailRead }) {
  const uiText = useUiText()
  const rows = detail.canvas_locations
  if (!rows) return <p>{uiText('画布用途未核清')}</p>
  if (!rows.length) return null
  return <section style={{ overflowWrap: 'anywhere' }}>
    <strong>{uiText('可见画布用途 · {{count}} 处', { count: rows.length })}</strong>
    <ul>{rows.map(row => {
      const project = row.project_id
      const base = project && row.chapter_id
        ? '/projects/' + encodeURIComponent(project) + '/chapters/' + encodeURIComponent(row.chapter_id)
        : ''
      const label = [project && detail.projects?.[project], row.chapter_title, row.canvas_name,
        row.card_name, uiText(row.kind === 'cover' ? '画布封面' : reasonLabels[row.kind]),
        row.kind === 'selection' && (row.alternative_id ? uiText('备选拍法') + ' ' + row.alternative_id : uiText('原拍法')),
        row.position_id && uiText('制作位置') + ' ' + row.position_id].filter(Boolean).join(' › ')
      const path = base + '/canvases/' + encodeURIComponent(row.canvas_id) + (row.card_id ? '?card=' + encodeURIComponent(row.card_id) : '')
      return <li key={[path, row.kind, row.alternative_id, row.position_id].join(':')}>
        {project && !base ? label : <a href={path} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', paddingBlock: 6 }}>{label}</a>}
      </li>
    })}</ul>
  </section>
}
