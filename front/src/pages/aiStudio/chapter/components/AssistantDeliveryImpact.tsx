import { DesignLocation } from './designFocus'
import { useContext, useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioChaptersService, StudioGenerationCanvasesService, type CanvasRead, type PlanRead, type ShotDesignCard } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { deliveryShots, videoSourceReady } from './UndeliveredProgress'
import { deliveryItems } from './deliveryItems'
import { structureGroups } from './structureGroups'
import { arrangedPositions, positionLabels } from '../../generationCanvas/ShotPositions'

/** 独立读取已保存方案，不使用编辑草稿、借用材料或标准交付的提交状态。 */
export function AssistantDeliveryImpact({ projectId, plan, sceneId }: { plan: PlanRead; projectId: string; sceneId: string }) {
  const prepare = useContext(DesignLocation)?.prepareDelivery
  const t = useUiText()
  const [view, setView] = useState<PlanRead>()
  const [canvas, setCanvas] = useState<CanvasRead>()
  const [scope, setScope] = useState('scene')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const open = async () => {
    setLoading(true)
    setError('')
    setScope('scene')
    try {
      const { data } = await StudioChaptersService.getShootingPlan({ chapterId: plan.chapter_id, planId: plan.id })
      if (!data || data.revision !== plan.revision || data.basis_version !== plan.basis_version ||
        !data.shooting_order.includes(sceneId)) throw new Error(t('方案已变化，请重开方案核对'))
      const canvasId = data.first_delivery?.canvas_id
      const paired = canvasId && (await StudioGenerationCanvasesService.canvasGet({ projectId, canvasId })).data
      if (canvasId && (!paired || paired.id !== canvasId || paired.document.fixed_source?.shooting_plan_id !== plan.id ||
        paired.document.fixed_source.chapter_id !== plan.chapter_id)) throw new Error(t('请核对原画布与方案差异'))
      setCanvas(paired || undefined)
      setView(data)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  if (!view) return <>
    <Button loading={loading} onClick={open}>{t('预览交付影响')}</Button>
    {error && <Alert type="warning" message={error} />}
  </>
  const records = new Map((view.first_delivery ? [view.first_delivery, ...(view.additions ?? [])] : [])
    .flatMap(batch => deliveryItems(batch).map(row => [row.shot_id, row] as const)))
  const changed = new Set(structureGroups(view).flatMap(group => group.current.map(shot => shot.id)))
  const { shots, labels } = deliveryShots(view, scope === 'scene' ? [sceneId] : view.shooting_order, t)
  const visible = shots.filter(({ shot }) => scope === 'all' || scope === 'scene' || scope === shot.id)
  return <section aria-label={t('交付影响')}>
    <Button onClick={() => setView(undefined)}>{t('收起交付影响')}</Button>
    <p>{view.name} · {t('修订')} {view.revision} · {canvas
      ? [t('原配对画布'), canvas.document.name, canvas.id, t('修订'), canvas.revision].join(' · ')
      : t('首次交付将新建配对画布并固定整稿。')} {t('仅预览，不写入或生成。')}</p>
    <label>{t('预览范围')} <select aria-label={t('预览范围')} value={scope} onChange={event => setScope(event.target.value)}>
      <option value="scene">{t('当前场次')}</option>
      <option value="all">{t('全部拍摄场次')}</option>
      {view.shots?.map((shot, index) => <option key={shot.id} value={shot.id}>{t('第 {{count}} 镜', { count: index + 1 })}</option>)}
    </select></label>
    {scope === 'scene' && prepare && view.first_delivery?.canvas_id === plan.first_delivery?.canvas_id &&
      view.additions?.length === plan.additions?.length && visible.some(({ eligible, shot }) =>
      eligible && !changed.has(shot.id) && !records.has(shot.id)) &&
      <Button onClick={() => { setView(undefined); prepare(sceneId) }}>
        {t(canvas ? '在交付区核对本场补交' : '在交付区核对本场首交')}
      </Button>}
    {!visible.length && <p>{t('没有范围内的正式镜头，请核对拍摄顺序和文字分镜。')}</p>}
    {visible.map(({ shot, index, truncated, blocked, missing, review, takes }) => {
      const scene = view.structured_script.scenes.find(row => row.items.some(item => shot.item_ids.includes(item.id)))
      const record = records.get(shot.id)
      const card = canvas?.document.cards?.find((c): c is ShotDesignCard =>
        c.type === 'direction.shot' && c.id === record?.card_id && 'shot_id' in c && c.shot_id === shot.id)
      const basis = record && canvas?.document.fixed_source?.shot_basis?.[record.card_id]
      const actual = card ? arrangedPositions(card) : []
      const fixed = [...basis?.still_positions ?? [], ...basis?.video_positions ?? []]
      const reason = changed.has(shot.id) ? t('拆合冲突，请到设计差异核对整组镜头。')
        : record && view.withdrawals?.some(row => row.card_id === record.card_id) ? t('已撤镜，拒绝自动重建，请核对撤下记录。')
        : record && (!card || basis?.shot.id !== shot.id || record.scene_id !== scene?.id)
          ? t('原镜卡或依据不符，拒绝补交，请核对原画布。')
        : truncated ? t('拒绝截断跨场镜头，请核对完整场次。')
        : blocked ? t('镜头存在冲突，请核对文字分镜。')
          : missing.length ? t('受限，请先完成前场分镜。')
            : review || view.structured_script.identity_basis?.status !== 'confirmed' ? t('受限，请先核对剧本与身份。') : ''
      const positions = takes.flatMap(take => [...take.stills, ...take.videos])
      return <article key={shot.id}>
        <strong>{[...new Set(shot.item_ids.map(id => labels.get(id)))].join('、')} · {t('第 {{count}} 镜', { count: index + 1 })} · {shot.intent}</strong>
        <div>{shot.id} {record && <>→ {record.card_id}</>} · {reason || (record
          ? t('保留原镜卡与已有制作，变更请到设计差异核对。')
          : t(canvas ? '可补交新镜卡，请到交付区确认范围。' : '可纳入新镜卡，请到交付区确认范围。'))}</div>
        {positions.map(row => {
          const { position, approach_id } = row
          const id = position.position_id
          const existing = actual.find(item => item.position_id === id)
          const original = fixed.find(item => item.position.position_id === id)
          const action = reason ? t('本次不纳入')
            : existing?.manual_rebuild ? t('已解除来源，保留手动决定，请到画布核对。')
              : existing && (!original || original.approach_id !== approach_id || existing.purpose !== position.purpose)
                ? t('位置冲突，保留画布安排，请核对拍法。')
                : existing ? t('保留现有位置及选片，差异需单独确认。')
                  : original ? t('原位置已移除，拒绝自动重建，请核对画布。')
                    : 'mode' in row && (!scene || !view.video_models?.[scene.id] || !videoSourceReady(row, shot))
                      ? t('受限，请核对视频模型和图片输入，或在交付时排除该位置。')
                      : t(record ? '拟补充位置，请确认制作关系。' : '随新镜卡加入')
          return <div key={approach_id + id}>
            {t(positionLabels[position.purpose])} · {id} · {position.intent} · {action}
            {card?.productions?.filter(row => row.position_id === id).map(row => <span key={row.model_card_id}> → {row.model_card_id}</span>)}
          </div>
        })}
        {actual.filter(item => !positions.some(row => row.position.position_id === item.position_id)).map(item =>
          <div key={item.position_id}>{item.position_id} · {t('画布已有位置，保留不删除，请核对设计差异。')}</div>)}
        {!positions.length && <div>{t('仅镜头设计，未规划制作位置')}</div>}
      </article>
    })}
    <p>{t('预览范围外的镜头保持原状')} · {view.shots?.filter(s => !visible.some(row => row.shot.id === s.id)).map(s => s.id).join('、') || t('无')}</p>
  </section>
}
