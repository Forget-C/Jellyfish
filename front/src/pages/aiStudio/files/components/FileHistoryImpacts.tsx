import type { FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function FileHistoryImpacts({ detail }: { detail: FileDetailRead }) {
  const uiText = useUiText()
  const notes = Object.entries(detail.material_notes ?? {})
  if (!notes.length) return null
  return <section style={{ overflowWrap: 'anywhere' }}>
    <strong>{uiText('素材备注')}</strong>
    {notes.map(([canvas, note]) => <div key={canvas}>
      <small>{uiText('画布')} · #{canvas}</small>
      <p style={{ whiteSpace: 'pre-wrap' }}>{note}</p>
    </div>)}
    <p>{uiText('删除后保留备注文字，无法再复看原件。')}</p>
    {detail.usage_status === 'history' && <p>{uiText('需要额外确认，默认不纳入删除。')}</p>}
  </section>
}
