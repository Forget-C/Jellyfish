import { useState } from 'react'
import { Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument, CanvasSnapshot, ShotDesignCard, ShotProductionPosition, ShotSelection } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { arrangedPositions, positionText } from './ShotPositions'
import { ImageCardPreview } from './ImageContentCardSummary'
import { PlaybackContent } from './MediaContentEditor'

type Position = ReturnType<typeof arrangedPositions>[number]

/** 只按受理归属和结果序号取候选，文件分页与当前生成卡不参与匹配。 */
function candidates(doc: CanvasDocument, shot: ShotDesignCard, item: Position, runs: CanvasSnapshot['runs']) {
  const choices: ShotSelection[] = []
  const alternative = shot.alternatives?.[item.alternative - 1]?.alternative_id
  for (const run of runs) {
    const place = run.production
    if (place?.shot_card_id !== shot.id || (place.shot_id ?? shot.id) !== (shot.shot_id ?? shot.id)
      || place.position_id !== item.position_id || place.purpose !== item.purpose
      || (place.alternative_id ?? undefined) !== alternative) continue
    for (const node of run.nodes) {
      if (node.status !== 'succeeded' || !node.result_set_id) continue
      for (const output of node.outputs) {
        if (!output.file_id || output.available === false || !['image', 'video'].includes(output.modality)) continue
        choices.push({ card_id: node.card_id, run_id: run.id, file_id: output.file_id,
          position: output.source.position, modality: output.modality === 'image' ? 'image' : 'video' })
      }
    }
  }
  for (const source of item.external_sources ?? []) {
    const card = doc.cards?.find(c => c.id === source.card_id)
    if ((card?.type === 'content.image' || card?.type === 'content.video') && 'file_id' in card && card.file_id === source.file_id) {
      choices.push({ ...source, modality: card.type === 'content.image' ? 'image' : 'video' })
    }
  }
  return choices
}

export function ShotSelections({ canvas, shots, runs, onChange }: {
  canvas: CanvasDocument; shots: ShotDesignCard[]; runs: CanvasSnapshot['runs']; onChange?: (doc: CanvasDocument) => void
}) {
  const t = useUiText()
  const [preview, setPreview] = useState<ShotSelection>()
  const label = (pick: ShotSelection) => pick.card_id + ' · ' + (pick.position == null
    ? t('外部成果') : t('结果 {{index}}', { index: pick.position + 1 }))
  return <div className="generation-files-list">
     {preview && <small>{t('试看')} · {label(preview)} · {preview.file_id.slice(0, 8)}</small>}
    {preview && (preview.modality === 'image'
      ? <ImageCardPreview key={preview.file_id} fileId={preview.file_id} alt={label(preview)} />
      : <PlaybackContent key={preview.file_id} fileId={preview.file_id} type="video" label={label(preview)} />)}
    {shots.map(shot => <section key={shot.id}>
      <h4>{canvas.display_titles?.['card:' + shot.id] || shot.name || shot.id}</h4>
      {arrangedPositions(shot).map(item => {
        if (['audio', 'black', 'post', 'note'].includes(item.purpose)) return null
        const pick = item.selection
        const choose = (selection?: ShotSelection) => {
          const update = (p: ShotProductionPosition) => p.position_id === item.position_id ? { ...p, selection } : p
          onChange?.({ ...canvas, cards: canvas.cards?.map(card => card.id !== shot.id ? card : {
            ...shot, production_positions: shot.production_positions?.map(update),
            alternatives: shot.alternatives?.map(plan => ({ ...plan, production_positions: plan.production_positions?.map(update) })),
          }) })
        }
        return <Flex vertical gap={6} key={item.position_id}>
          <strong>{positionText(t, item)} · {pick ? t('已选用') + ' ' + label(pick) : t('未选片')}</strong>
          {pick && <Flex wrap gap={4}>
            <Button size="small" onClick={() => setPreview(pick)}>{t('试看')} · {pick.file_id.slice(0, 8)}</Button>
            <Button size="small" disabled={!onChange} onClick={() => choose()}>{t('取消选片')}</Button>
          </Flex>}
          {candidates(canvas, shot, item, runs).map(choice => {
            if (pick?.file_id === choice.file_id && pick.card_id === choice.card_id && pick.run_id === choice.run_id
              && pick.position === choice.position) return null
            return <Flex wrap gap={4} key={JSON.stringify(choice)}>
              <Button size="small" onClick={() => setPreview(choice)}>{t('试看')} · {choice.file_id.slice(0, 8)}</Button>
              <Button size="small" disabled={!onChange} onClick={() => choose(choice)}>
                {t(pick ? '替换为 {{name}}' : '选用 {{name}}', { name: label(choice) })}
              </Button>
            </Flex>
          })}
        </Flex>
      })}
    </section>)}
  </div>
}
