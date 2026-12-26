import { Alert } from 'antd'
import { useEffect, useState, type ReactNode } from 'react'
import { StudioChaptersService, type PlanSummary } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import { ChapterCanvasRow } from './ChapterCanvasRow'

export function ShootingPlanList({ chapterId, refresh, open, q, draftCount, children }: {
  q: string; draftCount: number; children: ReactNode
  chapterId: string; refresh: number; open: (id: string) => void
}) {
  const t = useUiText()
  const [plans, setPlans] = useState<PlanSummary[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioChaptersService.listShootingPlans({ chapterId })
    void request.then(({ data }) => {
      if (!request.isCancelled) { setPlans(data ?? []); setError('') }
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, refresh])
  const matches = plans.filter(plan => plan.name.toLowerCase().includes(q.toLowerCase()))
  if (!error && !matches.length && !draftCount) return null
  return <section className="chapter-canvas-drafts" aria-label={t('尚未交付')}>
    <div className="chapter-canvas-heading"><strong>{t('尚未交付')}</strong>{!error && <span>{matches.length + draftCount}</span>}</div>
    <div className="chapter-canvas-draft-items">
      {error && <Alert type="error" message={error} />}
      {matches.map(plan => <ChapterCanvasRow key={plan.id} id={'plan-' + plan.id} name={plan.name}
        label={plan.name} onClick={() => open(plan.id)}
        detail={<span className="chapter-canvas-progress">
          {t('共 {{count}} 场 · 已完成分镜 0 场', { count: plan.scene_count })} · {plan.current_script ? t('当前剧本') : t('较早剧本')} · {plan.id.slice(0, 8)}
        </span>} />)}
      {children}
    </div>
  </section>
}
