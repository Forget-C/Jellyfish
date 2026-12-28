import { Alert } from 'antd'
import type { PairedCanvasLoss, PlanLoss, PlanTaskLoss } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels: Record<string, string> = {
  cues: '共用时机', statement: '导演阐述', decisions: '导演决定', reasons: '理由', shared: '共同设计', art: '美术',
  camera: '摄影', sound: '声音', editing: '剪辑', blocking: '走位', continuity: '连续性',
  performance: '表演', spaces: '空间', queued: '排队中', running: '运行中', succeeded: '已完成',
  failed: '失败', cancelled: '已取消',
}

export const planBusy = (plan: PlanLoss) =>
  plan.editor !== null || plan.tasks.some(job => ['queued', 'running'].includes(job.status))

export function PlanLossDetails({ plan, paired, wholeChapter }: { plan: PlanLoss; paired?: boolean; wholeChapter?: boolean }) {
  const t = useUiText()
  const label = (key: string) => t(labels[key] ?? key)
  return <section style={{ overflowWrap: 'anywhere' }}>
    <strong>{plan.name} · {plan.id.slice(0, 8)} · {paired ? t('拍摄方案') : t('尚未交付')}</strong>
    <p>{t('共 {{count}} 场', { count: plan.scenes })} · {t('创作要求')} · {t('对象设计')} {plan.objects} · {t('形象')} {plan.looks}</p>
    {!!plan.designs.length && <p>{plan.designs.map(label).join(' · ')}</p>}
    <p>{t('任务')} {plan.tasks.length} · {plan.editor === null ? t('无活动编辑窗口') : t('编辑中') + ' ' + plan.editor}</p>
    <TaskLossDetails tasks={plan.tasks} />
    {planBusy(plan) && <Alert type="warning" message={t('请先结束方案编辑和在途任务，再重新预览')} />}
    {plan.references.map(row => <p key={[row.chapter_id, row.plan_id, row.scene_id, row.object_id].join('/')}>
      {(wholeChapter || row.plan_id === plan.id) && row.chapter_id === plan.chapter_id
        ? t('解除引用') : t('共享引用')} · {row.plan_name} · {row.purpose} · {row.file_id.slice(0, 8)}
    </p>)}
    {plan.hidden_references && <p>{t('另有无权查看的引用')}</p>}
    {!!plan.references.length && <p>{t('解除引用会保留项目文件。')}</p>}
  </section>
}

export function TaskLossDetails({ tasks }: { tasks: PlanTaskLoss[] }) {
  const t = useUiText()
  return <>{tasks.map(job => <p key={job.id}>{job.title} · {t(labels[job.status] ?? job.status)} · {job.id.slice(0, 8)}</p>)}</>
}

export function CanvasLossDetails({ canvas }: { canvas: PairedCanvasLoss }) {
  const t = useUiText()
  return <>
    <strong>{t('画布')} · {canvas.name} · {canvas.id.slice(0, 8)} · {t('修订')} {canvas.revision}</strong>
    <p>{t('画布当前内容（含人工修改）')} · {canvas.cards.join('、')}</p>
    <p>{t('独立补拍')} {canvas.extra_shots.length} · {canvas.extra_shots.join('、')}</p>
    <p>{t('运行历史')} {canvas.runs} · {t('成果')} {canvas.results} · {t('解除引用')} {canvas.files.length} {canvas.files.join('、')}</p>
    {canvas.blocked && <Alert type="warning" message={canvas.blocked} />}
  </>
}
