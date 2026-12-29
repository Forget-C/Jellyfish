import { isCurrentSelection } from './assistantReferences'
import { AssistantFileList } from './AssistantFileList'
import { StudioFilesService } from '../../../services/generated'
import { frameOriginals } from './frameOriginals'
import { useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasAssistantExchange, CanvasDocument, CanvasSnapshot, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { arrangedPositions, positionText } from './ShotPositions'
import { candidates, selectPosition } from './ShotSelections'

/** 只展示本轮实际读到的本画布目标。用户逐项点选前，模型回复和当前输出均不决定选片。 */
export function AssistantShotSelection({ fileReview, fileList, turn, canvas, runs, outputs, openRun, apply }: {
  fileList: React.Ref<HTMLElement>
  fileReview: (target: HTMLElement | null) => void
  turn: CanvasAssistantExchange
  canvas: CanvasDocument
  runs?: CanvasSnapshot['runs']
  outputs?: CanvasSnapshot['current_outputs']
  openRun: (runId: string) => void
  apply?: (update: (current: CanvasDocument) => CanvasDocument) => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  // 一次只保留一份授权结果，切换目标后忽略旧请求。文件管理打开时按原件重新查权。
  const [usage, setUsage] = useState<{ fileId: string; canvas: CanvasDocument; count?: number | null }>()
  const check = async (fileId: string) => {
    const pending = { fileId, canvas }
    setUsage(pending)
    let count: number | null = null
    try {
      const { data } = await StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
      if (data?.id === fileId && !data.deleted) count = data.visible_usage_count ?? 0
    } catch {
      // 不区分无权、目标消失及暂时不可用，不保留之前的跳转。
    }
    setUsage(current => current === pending ? { ...pending, count } : current)
  }
  const usageButton = (fileId: string) => {
    const active = usage?.canvas === canvas && usage.fileId === fileId
    const count = active ? usage.count : undefined
    return <>
      <WorkbenchButton size="small" variant="quiet" loading={active && count === undefined}
        aria-label={t('可见文件用途') + ' · ' + fileId} onClick={() => check(fileId)}>{t('可见文件用途')}</WorkbenchButton>
      {count === null && <span role="alert">{t('无法读取文件详情')}</span>}
      {typeof count === 'number' && <div role="status">
        {count ? t('使用中 · 可见位置 {{count}} 处，完整使用情况未核清', { count }) : t('使用情况未核清')}
        {' · '}<a ref={fileReview} href={'/files?file=' + encodeURIComponent(fileId)} target="_blank" rel="noopener noreferrer">{t('前往文件管理')}</a>
      </div>}
    </>
  }
  const observed = turn.read_cards?.filter(card => card.canvas_id === canvas.id &&
    (turn.context?.scope !== 'selection' || turn.context.target_card_ids.includes(card.card_id))) ?? []
  const read = new Set(observed.map(card => card.card_id))
  // 仅在回复读取时和当前仍为同一原件时提供交接。旧回复不能凭卡号改指替换件。
  const contents = new Set(observed.flatMap(({ card_id, file_id }) => file_id && canvas.cards?.some(
    card => card.id === card_id && 'file_id' in card && card.file_id === file_id) ? [file_id] : []))
  const accepted = new Map(runs?.map(run => [run.id, run.accepted_at]))
  const results = new Set<string>()
  const handoff: JSX.Element[] = []
  const frames = open ? frameOriginals(canvas, t) : []
  const positions = canvas.cards?.filter((shot): shot is ShotDesignCard => shot.type === 'direction.shot').flatMap(shot =>
    arrangedPositions(shot).flatMap(item => {
      const choices = candidates(canvas, shot, item, runs ?? []).filter(choice => read.has(shot.id) || read.has(choice.card_id))
      if (open) choices.forEach(choice => results.add(choice.file_id))
      if (open && read.has(shot.id)) {
        if (item.selection) results.add(item.selection.file_id)
        handoff.push(<div key={JSON.stringify([shot.id, item.position_id])}>
          {shot.name || shot.id} · {positionText(t, item)} · {item.selection?.file_id || t('缺项')}
          {item.selection && usageButton(item.selection.file_id)}
          {frames.filter(({ origin }) => choices.some(choice => choice.file_id === origin.source_file_id &&
            choice.card_id === origin.source_card_id && (!origin.result || (choice.run_id === origin.result.run_id &&
              choice.position === origin.result.position)))).map(frame => <div key={frame.key}>{frame.label}{frame.fileId && usageButton(frame.fileId)}</div>)}
        </div>)
      }
      if (!choices.length) return read.has(shot.id) ? [null] : []
      if (!open) return [null]
      return <section key={JSON.stringify([shot.id, item.position_id])} style={{ overflowWrap: 'anywhere' }}>
        <strong>{canvas.display_titles?.['card:' + shot.id] || shot.name} · {shot.id} · {!item.alternative && t('原拍法') + ' · '}{positionText(t, item)}</strong>
        {choices.map(choice => {
          const selected = item.selection?.file_id === choice.file_id && item.selection.card_id === choice.card_id
            && item.selection.run_id === choice.run_id && item.selection.position === choice.position
          const current = isCurrentSelection(choice, runs, outputs)
          const action = t(selected ? '已选用' : item.selection ? '替换' : '选用')
          const runId = choice.run_id
          const time = runId && accepted.get(runId)
          return <div key={JSON.stringify(choice)}>
            {choice.card_id} · {runId ? <>{t(current ? '当前输出' : '历史版本')} · {t('结果')} {(choice.position ?? 0) + 1}
              {time && <div>{new Date(time).toLocaleString()}</div>}
              <WorkbenchButton size="small" variant="quiet" aria-label={t('查看运行') + ' · ' + runId}
                onClick={() => { setUsage(undefined); openRun(runId) }}>{t('查看运行')} · {runId.slice(0, 8)}</WorkbenchButton>
            </> : t('外部成果')}
            <WorkbenchButton size="small" aria-label={action + ' · ' + choice.file_id} title={choice.file_id} disabled={!apply || selected}
              onClick={() => apply?.(doc => doc === canvas ? selectPosition(doc, shot, item, choice) : doc)}>
              {action} · {choice.file_id.slice(0, 8)}
            </WorkbenchButton>
          </div>
        })}
      </section>
    }))
  const reviewList = <AssistantFileList fileList={fileList} canvas={canvas} contents={contents} results={results} onPrepare={() => setUsage(undefined)} />
  if (!positions?.length) return contents.size ? reviewList : null
  return <>
    <WorkbenchButton variant="quiet" aria-expanded={open} onClick={() => { setUsage(undefined); setOpen(!open) }}>{t('选择拍法、位置和版本')}</WorkbenchButton>
    {open && <div><p>{t('要选用哪一版？请核对当前画布的具体成果。')}</p>{positions}
      {(!!handoff.length || !!contents.size || !!results.size) && <section ref={usage?.canvas === canvas && typeof usage.count !== 'number' ? fileReview : undefined} tabIndex={-1}
        aria-label={t('原件交接')} style={{ overflowWrap: 'anywhere' }}>
        <strong>{t('画布成果')} → {t('原件交接')}</strong>
        {handoff}
        {reviewList}
      </section>}
    </div>}
  </>
}
