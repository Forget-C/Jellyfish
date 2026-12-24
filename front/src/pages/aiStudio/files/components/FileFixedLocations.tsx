import type { FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { chapterLocation } from '../../directing/chapterNavigation'

const kinds: Record<string, string> = {
  take: 'Take', frame: '剪辑帧', annotation: '审片注释', revision: '固定修订', style: '项目风格',
}

export function FileFixedLocations({ detail }: { detail: FileDetailRead }) {
  const uiText = useUiText()
  const rows = detail.fixed_locations ?? []
  const pending = detail.usages?.filter(row => detail.unverified_directing_usages?.includes(row.id)) ?? []
  if (!rows.length && !pending.length) return null
  return <section style={{ overflowWrap: 'anywhere' }}>
    {rows.length > 0 && <strong>{uiText('仍需原件的制作记录 · 可见 {{count}} 处', { count: rows.length })}</strong>}
    {rows.map(row => <div key={row.kind + ':' + row.record_id}>
      {row.project_name}
      {row.chapter_id && <> › {row.chapter_title} › {row.sequence_title} #{row.sequence_id}</>}
      {' › '}{uiText(kinds[row.kind] ?? row.kind)} #{row.record_id}
      {' '}<a target="_blank" rel="noopener noreferrer"
        href={row.chapter_id ? chapterLocation(row.project_id, row.chapter_id) : '/projects/' + encodeURIComponent(row.project_id)}>
        {uiText(row.chapter_id ? '仅打开所属章节' : '仅打开所属项目')}
      </a>
    </div>)}
    {pending.length > 0 && <strong>{uiText('制作登记未核实，保留原件')}</strong>}
    {pending.map(row => <div key={row.id}>
      {row.project_id && (detail.projects?.[row.project_id] ?? row.project_id)} #{row.id}
    </div>)}
  </section>
}
