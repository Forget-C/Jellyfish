import { useState } from 'react'
import { Alert, Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { StudioGenerationCanvasesService as Canvases, type CanvasDocument, type ShotDesignCard, type VideoModelCard } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import type { ProductionContext } from './GenerationControl'
import { arrangedPositions } from './ShotPositions'
import { candidates } from './ShotSelections'
import { VideoFramePicker } from './VideoFramePicker'

/** 只在同一拍法的前段中选历史版本，固定图和首帧引用一次写入。 */
export function ShotHandoff({ canvas, runs, target, onChange, back }: Pick<ProductionContext, 'canvas' | 'runs'> & {
  target: string
  onChange?: (update: (current: CanvasDocument) => CanvasDocument) => void
  back: () => void
}) {
  const t = useUiText()
  const [file, setFile] = useState<string>()
  const [time, setTime] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const shot = canvas.cards?.find((c): c is ShotDesignCard => c.type === 'direction.shot' &&
    'productions' in c && !!c.productions?.some(link => link.model_card_id === target))
  const position = shot?.productions?.find(link => link.model_card_id === target)?.position_id
  const places = shot ? arrangedPositions(shot) : []
  const place = places.find(p => p.position_id === position)
  const previous = place && places.find(p => p.alternative === place.alternative && p.index === place.index - 1)
  const options = shot && previous ? candidates(canvas, shot, previous, runs).filter(c => c.modality === 'video') : []
  const selected = previous?.selection?.file_id
  const source = options.find(c => c.file_id === (file ?? selected)) ?? options[0]
  const note = shot && source && canvas.continuity_notes?.[shot.id]?.[source.file_id]
  const save = async () => {
    if (!source || time === undefined || !onChange) return
    setBusy(true)
    setError('')
    try {
      const node = runs.find(run => run.id === source.run_id)?.nodes.find(n => n.card_id === source.card_id)
      const result = node && { run_id: node.run_id, node_id: node.id, position: source.position ?? 0 }
      const { data } = await Canvases.canvasPrepareVideoFrame({ canvasId: canvas.id, projectId: canvas.project_id ?? '',
        requestBody: { request_id: crypto.randomUUID(), source_card_id: source.card_id, source_file_id: source.file_id, result, at_ms: time } })
      if (!data) throw Error(t('无法读取选帧素材'))
      const binding = { id: crypto.randomUUID(), input_port: 'first_frame',
        source: { canvas_id: canvas.id, card_id: data.id, port_id: 'image', position: 0 } }
      onChange(current => {
        const cards = current.cards ?? []
        const receiver = cards.find((c): c is VideoModelCard => c.id === target && c.type === 'model.video')
        if (!receiver || receiver.input_bindings?.some(b => b.input_port === 'first_frame')) return current
        return { ...current, cards: [...cards.map(c => c !== receiver ? c : {
          ...receiver, input_bindings: [...(receiver.input_bindings ?? []), binding],
        }), data] }
      })
      back()
    } catch (cause) { setError(apiErrorMessage(cause)) } finally { setBusy(false) }
  }
  return <Flex vertical gap="small" className="generation-files">
    <strong>{canvas.display_titles?.['card:' + target] || target} · {t('首帧')}</strong>
    {source ? <>
      <label>{t('前段视频')} <select aria-label={t('前段视频')} disabled={busy} value={source.file_id}
        onChange={event => { setTime(undefined); setError(''); setFile(event.target.value) }}>
        {options.map(c => <option key={c.file_id} value={c.file_id}>
          {t(c.file_id === selected ? '已选用' : '历史结果')} · {c.file_id}
        </option>)}
      </select></label>
      {note && <small>{t('已确认')} · {note.observation} · {t(note.decision)}</small>}
      <VideoFramePicker key={source.file_id} fileId={source.file_id} disabled={busy}
        initialMs={Math.round((previous?.use_seconds ?? 0) * 1000)} onPosition={setTime} />
      <Button disabled={!onChange || busy || time === undefined} onClick={save}>{t('固定为后段首帧')}</Button>
    </> : <small>{t('前段暂无可用视频')}</small>}
    {error && <Alert type="error" message={error} />}
    <Button disabled={busy} onClick={back}>{t('取消')}</Button>
  </Flex>
}
