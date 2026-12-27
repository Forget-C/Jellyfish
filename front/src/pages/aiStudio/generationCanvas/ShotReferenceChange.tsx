import { useState } from 'react'
import { Alert, Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasDocument, CanvasSnapshot, ShotSelection, VideoModelCard } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useVideoSourceStatus } from './videoSourceStatus'
import { useUiText } from '../../../uiText'

/** 只枚举由原选片固定的实际首帧用法。动态处理卡与未采用的连线不参与替换。 */
export function ShotReferenceChange({ canvas, runs, pick, choice, apply }: {
  canvas: CanvasDocument
  runs: CanvasSnapshot['runs']
  pick: ShotSelection
  choice: ShotSelection
  apply: (update: (current: CanvasDocument) => CanvasDocument) => void
}) {
  const t = useUiText()
  const [review, setReview] = useState<CanvasDocument>()
  const [target, setTarget] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const status = useVideoSourceStatus(review === canvas ? choice.file_id : undefined)
  const cards = canvas.cards ?? []
  const uses = cards.filter((card): card is VideoModelCard => card.type === 'model.video').flatMap(receiver =>
    (receiver.input_bindings ?? []).flatMap(binding => {
      if (binding.input_port !== 'first_frame' || binding.source.canvas_id !== canvas.id) return []
      const image = cards.find(card => card.id === binding.source.card_id)
      const origin = image && 'frame_origin' in image && image.frame_origin
      if (!origin || origin.source_file_id !== pick.file_id || origin.source_card_id !== pick.card_id ||
        (origin.result?.run_id ?? null) !== (pick.run_id ?? null) || (origin.result?.position ?? null) !== (pick.position ?? null)) return []
      return [{ receiver, binding, origin }]
    }))
  if (!uses.length) return null
  const use = uses.find(item => item.receiver.id === target)
  const confirm = async () => {
    if (status !== 'available' || !use || review !== canvas || busy) return
    setBusy(true)
    setError('')
    try {
      const { receiver, binding, origin } = use
      const node = runs.find(run => run.id === choice.run_id)?.nodes.find(n => n.card_id === choice.card_id)
      const result = node && { run_id: node.run_id, node_id: node.id, position: choice.position ?? 0 }
      const { data } = await Canvases.canvasPrepareVideoFrame({ canvasId: canvas.id, projectId: canvas.project_id ?? '',
        requestBody: { request_id: crypto.randomUUID(), source_card_id: choice.card_id, source_file_id: choice.file_id,
          result, ...origin.boundary ? { boundary: origin.boundary } : { at_ms: origin.at_ms } } })
      if (!data) throw Error(t('无法读取选帧素材'))
      // 取帧期间任何编辑都会使此次核对失效。保留原图供其他引用继续使用。
      apply(current => current !== canvas ? current : {
        ...current, cards: [...cards.map(card => card !== receiver ? card : {
          ...receiver, input_bindings: receiver.input_bindings?.map(item => item !== binding ? item : {
            ...binding, source: { ...binding.source, card_id: data.id },
          }),
        }), data],
      })
    } catch (cause) { setError(apiErrorMessage(cause)) } finally { setBusy(false) }
  }
  if (review !== canvas) return <Button size="small" onClick={() => {
    setReview(canvas); setTarget(undefined); setError('')
  }}>{t('同时更新参考')}</Button>
  return <Flex vertical gap={4} style={{ overflowWrap: 'anywhere' }}>
    <strong>{pick.file_id} → {choice.file_id}</strong>
    {uses.map(({ receiver }) => <Button key={receiver.id} size="small" disabled={busy}
      aria-pressed={target === receiver.id} onClick={() => { setTarget(receiver.id); setError('') }}>
      {t('更新首帧')} · {canvas.display_titles?.['card:' + receiver.id] || receiver.id}
    </Button>)}
    {status === 'unavailable' && <Alert type="error" message={t('无法提取，请选择可用的完整视频成果')} />}
    {use && status === 'available' && <small>{use.origin.boundary ? t('提取尾帧') : (use.origin.at_ms / 1000).toFixed(3) + ' ' + t('秒')}
      {' · '}{t('可编辑，取帧成功后一起应用。其他参考保持不变。')}</small>}
    <Button size="small" disabled={!use || busy || status !== 'available'} onClick={confirm}>{t('确认换片并更新参考')}</Button>
    <Button size="small" disabled={busy} onClick={() => setReview(undefined)}>{t('取消')}</Button>
    {error && <Alert type="error" message={error} />}
  </Flex>
}
