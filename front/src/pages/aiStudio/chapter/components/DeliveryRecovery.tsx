import { deliveryItems } from './deliveryItems'
import { Alert, Button, Select } from 'antd'
import { useEffect, useState } from 'react'
import { StudioGenerationCanvasesService as Canvases, type CanvasDocument, type CanvasRead,
  type DeliveredShotBasis, type DeliverySelection, type PlanRead, type ShotDesignCard } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { arrangedPositions, positionLabels } from '../../generationCanvas/ShotPositions'
import { roleByPurpose } from '../../generationCanvas/ShotProductions'
import { rememberDetached } from '../../generationCanvas/productionRebuild'

// 只从交付依据恢复镜头和主拍法空位。已移除的制作来源、选片与备选不能从现方案猜测。
function restoreShot(id: string, basis: DeliveredShotBasis, name: string): ShotDesignCard {
  const { shot } = basis
  const field = (text?: string) => text ? { text, authorship: 'user' as const } : {}
  return {
    id, name, type: 'direction.shot', shot_id: shot.id,
    narrative_role: field(shot.intent), visible_result: field(shot.picture), sound: field(shot.sound),
    estimated_duration: field(shot.duration + ' 秒'), design_requirements: { cinematography: shot.technique },
    production_positions: [
      ...basis.still_positions?.map(row => ({ ...row.position, manual_rebuild: true })) ?? [],
      ...basis.video_positions?.filter(row => row.approach_id === shot.id).map(row => ({
        ...row.position, manual_rebuild: true, use_seconds: row.end_seconds - row.start_seconds,
      })) ?? [],
    ],
  }
}

/** 明确恢复是画布编辑。只写用户看到的修订，保留方案及首交记录。 */
export function DeliveryRecovery({ plan, selection, projectId, disabled }: {
  plan: PlanRead; selection: DeliverySelection[]; projectId: string; disabled: boolean
}) {
  const t = useUiText()
  const [canvas, setCanvas] = useState<CanvasRead>()
  const [error, setError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [needsRead, setNeedsRead] = useState(false)
  const [busy, setBusy] = useState(false)
  const [kept, setKept] = useState<string[]>([])
  const [models, setModels] = useState<Record<string, string | undefined>>({})
  const first = plan.first_delivery!
  const canvasId = first.canvas_id
  useEffect(() => {
    const request = Canvases.canvasGet({ canvasId, projectId })
    request.then(({ data }) => setCanvas(data ?? undefined)).catch(e => {
      if (!request.isCancelled) setError(apiErrorMessage(e))
    })
    return () => request.cancel()
  }, [canvasId, projectId])
  const document = canvas?.document
  if (error) return <Alert type="error" message={error} />
  if (!canvas || !document || document.fixed_source?.shooting_plan_id !== plan.id) return null
  const cards = document.cards ?? []
  const shots = cards.filter((c): c is ShotDesignCard => c.type === 'direction.shot')
  const owned = new Set(shots.flatMap(s => s.productions?.map(p => p.model_card_id) ?? []))
  const history = [first, ...plan.additions ?? []].flatMap(deliveryItems)
  const refresh = async () => {
    setBusy(true)
    try {
      const { data } = await Canvases.canvasGet({ canvasId, projectId })
      if (!data) throw new Error(t('请重新打开画布核对结果'))
      setCanvas(data)
      setModels({})
      setNeedsRead(false)
      setSubmitError('')
    } catch (e) {
      setSubmitError(t('已保存，请重新读取画布核对结果') + ' · ' + apiErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const locked = busy || needsRead
  const save = async (next: CanvasDocument) => {
    setSubmitError('')
    setBusy(true)
    try {
      const { data } = await Canvases.canvasSave({ canvasId, projectId, requestBody: {
        expected_revision: canvas.revision, request_id: crypto.randomUUID(), document: rememberDetached(document, next),
      } })
      if (!data) throw new Error(t('请重新打开画布核对结果'))
      setNeedsRead(true)
      await refresh()
    } catch (e) {
      setSubmitError(t('关联或恢复未确认，请核对后重试') + ' · ' + apiErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const keep = (key: string) => <Button disabled={locked} onClick={() => setKept([...kept, key])}>{t('保留现状')}</Button>
  return <>
    {submitError && <Alert type="error" message={submitError} />}
    {needsRead && <Button loading={busy} onClick={refresh}>{t('重新读取画布')}</Button>}
    {selection.map(row => {
    const id = history.find(item => item.shot_id === row.shot_id)?.card_id
    const basis = id && document.fixed_source?.shot_basis?.[id]
    if (!id || !basis || basis.shot.id !== row.shot_id || kept.includes(id)) return null
    const name = t('第 {{count}} 镜', { count: (plan.shots ?? []).findIndex(s => s.id === row.shot_id) + 1 })
    const current = shots.find(s => s.id === id && s.shot_id === row.shot_id)
    if (!current) {
      if (cards.some(c => c.id === id) || shots.some(s => s.shot_id === row.shot_id)) return <p key={id}>{name} · {t('请核对原画布与方案差异')}</p>
      return <div key={id}>
        <p>{name} · {t('镜头已移除')} · {basis.shot.intent} · {t('按交付依据恢复镜头和主拍法空位，保留其他卡，不恢复来源、选片或备选。')}</p>
        {keep(id)}
        <Button disabled={disabled || locked} onClick={() => save({ ...document, cards: [...cards, restoreShot(id, basis, name)] })}>
          {t('仅重新加入镜头')}
        </Button>
      </div>
    }
    const positions = arrangedPositions(current)
    return positions.map((pos, index) => {
      const key = id + ':' + pos.position_id
      const role = roleByPurpose[pos.purpose]
      if (!role || kept.includes(key) || !row.position_ids?.includes(pos.position_id) ||
        pos.external_sources?.length || current.productions?.some(p => p.position_id === pos.position_id)) return null
      const type = role === 'segment' ? 'model.video' : 'model.image'
      const options = cards.filter(c => c.type === type && !owned.has(c.id)).map(c => ({
        value: c.id, label: [document.display_titles?.['card:' + c.id], 'model_id' in c && c.model_id, c.id].filter(Boolean).join(' · '),
      }))
      const link = () => {
        const selected = models[key]
        if (selected && !options.some(option => option.value === selected)) return
        const model = selected || crypto.randomUUID()
        // 按拍法内顺序插回，不调整其他位置、尝试或备选的相对顺序。
        const productions = [...current.productions ?? []]
        const later = new Set(positions.slice(index + 1).filter(p => p.alternative === pos.alternative).map(p => p.position_id))
        const before = productions.findIndex(item => item.position_id && later.has(item.position_id))
        productions.splice(before < 0 ? productions.length : before, 0, { role, model_card_id: model, position_id: pos.position_id })
        const next = cards.map(c => c.id !== id ? c : { ...current, productions })
        if (!selected) next.push({ id: model, type })
        return save({ ...document, cards: next })
      }
      return <div key={key}>
        <p>{name} · {t(positionLabels[pos.purpose])} {pos.index + 1} · {pos.intent || pos.position_id} · {t(pos.manual_rebuild ? '已解除来源，可重连或重建' : '仍需来源')}</p>
        {keep(key)}
        <Select allowClear disabled={locked} virtual={false} style={{ width: 240 }} aria-label={t('选择未归属生成卡')} placeholder={t('选择未归属生成卡')}
          value={models[key]} options={options} onChange={value => setModels({ ...models, [key]: value })} />
        <Button disabled={disabled || locked} onClick={link}>{t(models[key] ? '确认关联已有卡' : '确认新增空白生成卡')}</Button>
      </div>
    })
  })}</>
}
