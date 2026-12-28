import { deliveryItems } from './deliveryItems'
import { useState } from 'react'
import { Alert, Button, Modal } from 'antd'
import { ShotDeletionReview } from '../../generationCanvas/ShotArrangement'
import { arrangedPositions } from '../../generationCanvas/ShotPositions'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, StudioGenerationCanvasesService, type CanvasRead, type CanvasSnapshot, type ShotWithdrawal, type ShotDesignCard, type PlanRead, type PlanShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 补交位置可能重复引用同一镜卡。按回执去重，不能据此推断卡片现在仍存在。 */
export function DeliveryScopeImpact({ plan, removing, withdrawal }: { plan: PlanRead; removing?: PlanShot[]; withdrawal?: Access }) {
  const t = useUiText()
  if (!plan.first_delivery) return null
  const records = new Map([plan.first_delivery, ...(plan.additions ?? [])].flatMap(batch =>
    deliveryItems(batch).map(row => [row.card_id, row] as const)))
  const scenes = plan.structured_script.scenes
  const active = new Set(plan.shooting_order)
  const excluded = new Set(scenes.filter(scene => !active.has(scene.id)).flatMap(scene => scene.items.map(item => item.id)))
  const current = new Set(plan.shots?.filter(shot => !shot.item_ids.some(id => excluded.has(id))).map(shot => shot.id))
  const affected = [...records.values()].filter(row => removing
    ? removing.some(shot => shot.id === row.shot_id) : !current.has(row.shot_id))
  if (!affected.length) return null
  return <div style={{ overflowWrap: 'anywhere' }}>
    <p>{!removing && <>{t('累计交付 {{count}} 镜', { count: records.size })} · </>}
      {t('停止后续交付 {{count}} 镜', { count: affected.length })} · {t('保留画布内容、来源、补拍和选片，不取消已受理任务。')}</p>
    <details>
      <summary>{t('查看受影响的交付记录')}</summary>
      {affected.map(row => <p key={row.card_id}>{t('第 {{count}} 场', { count: scenes.findIndex(s => s.id === row.scene_id) + 1 })}
        {' · '}{row.shot_id} → {row.card_id}</p>)}
    </details>
    {withdrawal && affected.map(row => <WithdrawShot key={row.card_id} plan={plan} cardId={row.card_id} shotId={row.shot_id} {...withdrawal} />)}
  </div>
}

type Access = { projectId: string; editToken: string; disabled: boolean }

function WithdrawShot({ plan, cardId, shotId, projectId, editToken, disabled }: Access & {
  plan: PlanRead; cardId: string; shotId: string
}) {
  const t = useUiText()
  const [review, setReview] = useState<{ canvas: CanvasRead; runtime: CanvasSnapshot }>()
  const [saved, setSaved] = useState<ShotWithdrawal>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const previous = saved ?? plan.withdrawals?.find(item => item.card_id === cardId)
  if (previous) return <p>{t('已撤下镜卡 {{id}}', { id: cardId })} · {t('画布修订')} {previous.canvas_revision}
    {' · '}{t('保留生成卡和原件')} {previous.model_ids.concat(previous.file_ids).join('、')}</p>
  const load = async () => {
    setBusy(true)
    setError('')
    const params = { projectId, canvasId: plan.first_delivery!.canvas_id }
    try {
      const [canvas, runtime] = await Promise.all([
        StudioGenerationCanvasesService.canvasGet(params), StudioGenerationCanvasesService.canvasRuntime(params),
      ])
      if (!canvas.data?.document.cards?.some(c => c.id === cardId && c.type === 'direction.shot' && 'shot_id' in c && c.shot_id === shotId)
        || !runtime.data) throw new Error(t('无法核实原镜卡，请重开画布核对'))
      setReview({ canvas: canvas.data, runtime: runtime.data })
    } catch (cause) { setError(apiErrorMessage(cause)) } finally { setBusy(false) }
  }
  const confirm = async () => {
    if (!review) return
    setBusy(true)
    try {
      const result = await StudioChaptersService.withdrawPlanShot({
        planId: plan.id, chapterId: plan.chapter_id, projectId,
        requestBody: { revision: plan.revision, basis_version: plan.basis_version, edit_token: editToken,
          card_id: cardId, canvas_revision: review.canvas.revision, run_ids: review.runtime.runs.map(run => run.id) },
      })
      if (result.data?.card_id !== cardId) throw new Error(t('无法核实撤下结果，请重开方案核对'))
      setSaved(result.data)
    } catch (cause) { setError(apiErrorMessage(cause)) } finally { setReview(undefined); setBusy(false) }
  }
  const doc = review?.canvas.document
  const shot = doc?.cards?.find((c): c is ShotDesignCard => c.id === cardId && c.type === 'direction.shot')
  const edges = doc?.edges?.filter(edge => edge.target_card === cardId || edge.source_card === cardId) ?? []
  const uncertain = review?.runtime.runs.flatMap(run => run.nodes)
    .find(node => node.stage === 'submission_unknown' || node.stage === 'tracking_stopped')
  const blocked = !!uncertain || review?.runtime.runs.some(run => run.lifecycle === 'active') || edges.some(edge => edge.source_card === cardId)
  return <div>
    <Button disabled={disabled || busy} onClick={load} danger>{t('撤下镜卡 {{id}}', { id: cardId })}</Button>
    {error && <Alert message={error} type="warning" />}
    {review && doc && shot?.type === 'direction.shot' && <Modal open title={t('核对撤下影响')}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      onCancel={() => !busy && setReview(undefined)} onOk={confirm} confirmLoading={busy}
      okText={t('确认撤下')} okButtonProps={{ danger: true, disabled: disabled || blocked }}>
      <p>{shot.name} · {shotId} → {cardId} · {t('画布修订')} {review.canvas.revision}</p>
      <p>{t('只撤下本镜卡及直接关系，保留生成卡、补拍、历史和原件，不取消任务。')}</p>
      <ShotDeletionReview canvas={doc} ids={[cardId]} />
      {arrangedPositions(shot).map(item => <p key={item.position_id}>{item.position_id} · {item.selection?.file_id}
        {' '}{item.external_sources?.map(source => source.card_id + ' → ' + source.file_id).join('、')}</p>)}
      <p>{t('解除制作归属')} · {shot.productions?.map(item => item.model_card_id).join('、') || t('无')}</p>
      <p>{t('关联连线')} · {edges.map(edge => edge.source_card + ' → ' + edge.target_card).join('、') || t('无')}</p>
      <p>{t('画布运行记录')} · {review.runtime.runs.map(run => [run.id, ...run.nodes.map(node => node.card_id + ' · ' + (node.task_id ?? node.status))].join(' → ')).join('、') || t('无')}</p>
      {uncertain ? <Alert type="warning" message={t('远端回执待核实，停止跟踪不代表远端已取消。请先核对原任务。') + ' ' + uncertain.task_id} />
        : blocked && <Alert type="warning" message={t('仍有运行中任务或下游引用，请处理后重新核对。')} />}
    </Modal>}
  </div>
}
