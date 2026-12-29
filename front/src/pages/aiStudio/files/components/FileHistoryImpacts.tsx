import { useState, type ReactNode } from 'react'
import { Button, Checkbox } from 'antd'
import { StudioGenerationCanvasesService as Canvases } from '../../../../services/generated'
import type { CanvasCheckReportRead, FileDetailRead, FileReportImpact } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { CheckReportDetails } from '../../generationCanvas/CheckReportDetails'

function ReportReview({ impact }: { impact: FileReportImpact }) {
  const uiText = useUiText()
  const [report, setReport] = useState<CanvasCheckReportRead | null>()
  const [loading, setLoading] = useState(false)
  const inspect = async () => {
    if (report) {
      setReport(undefined)
      return
    }
    setLoading(true)
    const scope = { projectId: impact.project_id ?? '', canvasId: impact.canvas_id }
    try {
      const response = impact.check_card_id
        ? await Canvases.canvasCheckReports({ ...scope, cardId: impact.check_card_id })
        : await Canvases.canvasCheckArchivedReports(scope)
      setReport(response.data?.find(item => item.id === impact.report_id) ?? null)
    } catch {
      setReport(null)
    } finally {
      setLoading(false)
    }
  }
  return <div>
    <Button type="link" loading={loading} onClick={inspect} aria-expanded={!!report}
      style={{ whiteSpace: 'normal', height: 'auto', maxWidth: '100%', paddingInline: 0 }}>
      {report ? uiText('收起验收报告') : uiText('查看验收报告')} #{impact.report_id}
    </Button>
    {report === null && <p role="status">{uiText('无法核对报告，请刷新文件详情。')}</p>}
    {report && <CheckReportDetails report={report} />}
  </div>
}

export function FileHistoryImpacts({ detail, onRecheck, deletion }: {
  detail: FileDetailRead; onRecheck?: () => void; deletion?: (reset: () => void) => ReactNode
}) {
  const uiText = useUiText()
  const notes = Object.entries(detail.material_notes ?? {})
  const reports = detail.report_impacts ?? []
  // 本次详情内按原件核对，不授予删除权限。失去可见性或影响变化时旧选择不能复活。
  const scope = JSON.stringify([detail.id, detail.deletion_revision, detail.usage_status, detail.history_eligibility, detail.projects, notes, reports])
  const [review, setReview] = useState({ scope, included: false, changed: false })
  if (review.scope !== scope) {
    setReview({ scope, included: false, changed: review.included })
  }
  const eligible = detail.history_eligibility === 'eligible'
  const extra = detail.history_eligibility === 'extra_confirmation'
  const retained = detail.usage_status === 'history' && !eligible && !extra
  if (!eligible && !extra && !retained && !notes.length && !reports.length) return null
  return <section style={{ overflowWrap: 'anywhere' }}>
    {retained && <p>{uiText('历史来源或归属处理权限未核清，请保留原件。')}</p>}
    {eligible && <strong>{uiText('可删除，仅预览，仍需本人确认。')}</strong>}
    {(eligible || extra) && <p>{uiText('原件删除后无法恢复，不能再播放、下载或选用。任务记录和原结论保留。')}</p>}
    {!!notes.length && <>
      <strong>{uiText('素材备注')}</strong>
      {notes.map(([canvas, note]) => <div key={canvas}>
        <small>{uiText('画布')} · #{canvas}</small>
        <p style={{ whiteSpace: 'pre-wrap' }}>{note}</p>
      </div>)}
      <p>{uiText('删除后保留备注文字，无法再复看原件。')}</p>
    </>}
    {!!reports.length && <>
      <strong>{uiText('送验材料')} · {detail.name} #{detail.id}</strong>
      {reports.map(impact => <ReportReview key={detail.id + ':' + impact.report_id} impact={impact} />)}
      <p>{uiText('删除后保留报告、文字证据和原结论，无法再复看这份材料。')}</p>
    </>}
    {extra && onRecheck && <>
      <p>{uiText('需要额外确认，默认不纳入删除。')}</p>
      {review.changed && <p role="status">{uiText('文件影响已变化，请重新核对。')}</p>}
      <Checkbox checked={review.included} onChange={event => {
        setReview({ scope, included: event.target.checked, changed: false })
        if (event.target.checked) onRecheck()
      }}>{uiText('纳入本次历史影响核对')}</Checkbox>
      {review.included && <p role="status">{uiText('仅核对当前文件，关闭详情后取消选择，不会删除原件。')}</p>}
      {review.included && deletion?.(() => setReview({ scope, included: false, changed: false }))}
    </>}
    {onRecheck && (eligible || extra) && <Button size="small" onClick={onRecheck}>{uiText('重新核对影响')}</Button>}
  </section>
}
