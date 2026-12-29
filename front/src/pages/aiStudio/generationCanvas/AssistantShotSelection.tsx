import { frameOriginals } from './frameOriginals'
import { useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasAssistantExchange, CanvasDocument, CanvasSnapshot, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { arrangedPositions, positionText } from './ShotPositions'
import { candidates, selectPosition } from './ShotSelections'

/** 只展示本轮实际读到的本画布目标。用户逐项点选前，模型回复和当前输出均不决定选片。 */
export function AssistantShotSelection({ turn, canvas, runs, outputs, openRun, apply }: {
  turn: CanvasAssistantExchange
  canvas: CanvasDocument
  runs?: CanvasSnapshot['runs']
  outputs?: CanvasSnapshot['current_outputs']
  openRun: (runId: string) => void
  apply?: (update: (current: CanvasDocument) => CanvasDocument) => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const read = new Set(turn.read_cards?.filter(card => card.canvas_id === canvas.id &&
    (turn.context?.scope !== 'selection' || turn.context.target_card_ids.includes(card.card_id))).map(card => card.card_id))
  const accepted = new Map(runs?.map(run => [run.id, run.accepted_at]))
  const handoff: JSX.Element[] = []
  const frames = open ? frameOriginals(canvas, t) : []
  const positions = canvas.cards?.filter((shot): shot is ShotDesignCard => shot.type === 'direction.shot').flatMap(shot =>
    arrangedPositions(shot).flatMap(item => {
      const choices = candidates(canvas, shot, item, runs ?? []).filter(choice => read.has(shot.id) || read.has(choice.card_id))
      if (open && read.has(shot.id)) {
        handoff.push(<div key={JSON.stringify([shot.id, item.position_id])}>
          {shot.name || shot.id} · {positionText(t, item)} · {item.selection?.file_id || t('缺项')}
          {frames.filter(({ origin }) => choices.some(choice => choice.file_id === origin.source_file_id &&
            choice.card_id === origin.source_card_id && (!origin.result || (choice.run_id === origin.result.run_id &&
              choice.position === origin.result.position)))).map(frame => <div key={frame.key}>{frame.label}</div>)}
        </div>)
      }
      if (!choices.length) return read.has(shot.id) ? [null] : []
      if (!open) return [null]
      return <section key={JSON.stringify([shot.id, item.position_id])} style={{ overflowWrap: 'anywhere' }}>
        <strong>{canvas.display_titles?.['card:' + shot.id] || shot.name} · {shot.id} · {!item.alternative && t('原拍法') + ' · '}{positionText(t, item)}</strong>
        {choices.map(choice => {
          const selected = item.selection?.file_id === choice.file_id && item.selection.card_id === choice.card_id
            && item.selection.run_id === choice.run_id && item.selection.position === choice.position
          const current = outputs?.[choice.card_id]?.some(output => output.file_id === choice.file_id)
          const action = t(selected ? '已选用' : item.selection ? '替换' : '选用')
          const runId = choice.run_id
          const time = runId && accepted.get(runId)
          return <div key={JSON.stringify(choice)}>
            {choice.card_id} · {runId ? <>{t(current ? '当前输出' : '历史版本')} · {t('结果')} {(choice.position ?? 0) + 1}
              {time && <div>{new Date(time).toLocaleString()}</div>}
              <WorkbenchButton size="small" variant="quiet" aria-label={t('查看运行') + ' · ' + runId}
                onClick={() => openRun(runId)}>{t('查看运行')} · {runId.slice(0, 8)}</WorkbenchButton>
            </> : t('外部成果')}
            <WorkbenchButton size="small" aria-label={action + ' · ' + choice.file_id} title={choice.file_id} disabled={!apply || selected}
              onClick={() => apply?.(doc => doc === canvas ? selectPosition(doc, shot, item, choice) : doc)}>
              {action} · {choice.file_id.slice(0, 8)}
            </WorkbenchButton>
          </div>
        })}
      </section>
    }))
  if (!positions?.length) return null
  return <>
    <WorkbenchButton variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{t('选择拍法、位置和版本')}</WorkbenchButton>
    {open && <div><p>{t('要选用哪一版？请核对当前画布的具体成果。')}</p>{positions}
      {!!handoff.length && <section aria-label={t('原件交接')} style={{ overflowWrap: 'anywhere' }}>
        <strong>{t('画布成果')} → {t('原件交接')}</strong>
        {handoff}
      </section>}
    </div>}
  </>
}
