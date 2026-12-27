import { useState } from 'react'
import { Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { arrangedPositions, positionText } from './ShotPositions'

/** 能从外部来源重新核实的完整片段才可跨镜头移动。受理归属、备选和连线不能靠猜测迁移。 */
function detachable(canvas: CanvasDocument, shot: ShotDesignCard) {
  return !!shot.production_positions?.length && shot.production_positions.every(item =>
    item.purpose === 'segment' && (!item.selection || (!item.selection.run_id &&
      item.external_sources?.some(source => source.card_id === item.selection?.card_id && source.file_id === item.selection.file_id))))
    && !shot.alternatives?.length && !shot.productions?.length && !shot.input_bindings?.length
    && !canvas.edges?.some(edge => [edge.source_card, edge.target_card].includes(shot.id))
    && !canvas.groups?.some(group => group.card_ids?.includes(shot.id))
    && !canvas.display_titles?.['card:' + shot.id]
}

function design({ id: _id, shot_id: _shot, production_positions: _parts, ...content }: ShotDesignCard) {
  return JSON.stringify(content)
}

export function ShotArrangement({ canvas, shots, index, apply }: {
  canvas: CanvasDocument; shots: ShotDesignCard[]; index: number; apply: (doc: CanvasDocument) => void
}) {
  const t = useUiText()
  const [review, setReview] = useState<{ action: '确认拆镜' | '确认合镜' | '确认调序'; original: CanvasDocument; after?: ShotDesignCard[] }>()
  const current = shots[index], next = shots[index + 1]
  const parts = current.production_positions ?? []
  const split = () => {
    const id = crypto.randomUUID()
    setReview({ action: '确认拆镜', original: canvas, after: detachable(canvas, current) ? [
      { ...current, production_positions: parts.slice(0, -1) },
      { ...current, id, shot_id: id, production_positions: parts.slice(-1) },
    ] : undefined })
  }
  const merge = () => {
    const combined = [...parts, ...(next.production_positions ?? [])]
    const safe = detachable(canvas, current) && detachable(canvas, next) && design(current) === design(next)
      && new Set(combined.map(item => item.position_id)).size === combined.length
    setReview({ action: '确认合镜', original: canvas, after: safe ? [{ ...current, production_positions: combined }] : undefined })
  }
  const describe = (items: ShotDesignCard[]) => items.map((shot, offset) => <div key={shot.id}>
    <strong>#{index + offset + 1} · {shot.name} · {shot.id.slice(0, 8)}</strong>
    {arrangedPositions(shot).map(item => <div key={item.position_id}>
      {positionText(t, item)} · {item.selection?.file_id.slice(0, 8) ?? t('未选片')}
    </div>)}
  </div>)
  if (canvas.storyboard) return null
  if (review?.original !== canvas) return <Flex wrap gap={4}>
    {next && <Button size="small" onClick={() => setReview({ action: '确认调序', original: canvas, after: [next, current] })}>
      {t('下移镜头')} {index + 1}</Button>}
    {next && <Button size="small" onClick={merge}>{t('合并下一镜')} {index + 1}</Button>}
    {parts.length > 1 && <Button size="small" onClick={split}>{t('拆出末段')} {index + 1}</Button>}
  </Flex>
  const before = review.action === '确认拆镜' ? [current] : [current, next]
  const after = review.after
  const confirm = () => {
    if (!after) return
    const cards = [...(canvas.cards ?? [])]
    const first = cards.indexOf(current)
    if (before.length === 2) cards.splice(cards.indexOf(next), 1, ...after.slice(1))
    cards.splice(first, 1, ...(before.length === 1 ? after : after.slice(0, 1)))
    apply({ ...canvas, cards })
    setReview(undefined)
  }
  return <section>
    {t('切换前')}{describe(before)}
    {after ? <>{t('切换后')}{describe(after)}</> :
      <p>{t('请人工核对。仅可拆合设计一致、无其他关联且选片来源明确的独立视频片段。')}</p>}
    <Flex wrap gap={4}>
      <Button size="small" onClick={() => setReview(undefined)}>{t('取消')}</Button>
      {after && <Button size="small" onClick={confirm}>{t(review.action)}</Button>}
    </Flex>
  </section>
}

export function ShotDeletionReview({ canvas, ids }: { canvas: CanvasDocument; ids: string[] }) {
  const t = useUiText()
  const cards = canvas.cards ?? []
  const shots = cards.filter((card): card is ShotDesignCard => card.type === 'direction.shot')
  const removed = shots.filter(shot => ids.includes(shot.id))
  if (!removed.length) return null
  const remaining = cards.filter(card => !ids.includes(card.id))
  return <>
    {removed.map(shot => <div key={shot.id}>
      {arrangedPositions(shot).map(item => {
        const file = item.selection?.file_id
        if (!file) return null
        const retained = remaining.flatMap(card => {
          if ('file_id' in card && card.file_id === file) return [canvas.display_titles?.['card:' + card.id] || card.id]
          const other = shots.find(entry => entry.id === card.id)
          return other ? arrangedPositions(other).filter(place => place.selection?.file_id === file)
            .map(place => other.id + ' · ' + positionText(t, place)) : []
        })
        return <div key={item.position_id}>
          <p>{t('解除选片')} · {shot.name} · {shot.id.slice(0, 8)} · {positionText(t, item)} · {file.slice(0, 8)}</p>
          {!!retained.length && <p>{t('保留用途')} · {retained.join('、')}</p>}
        </div>
      })}
      {shot.productions?.filter(link => !ids.includes(link.model_card_id)).map(link =>
        <p key={link.model_card_id}>{t('保留生成卡')} · {link.model_card_id}</p>)}
    </div>)}
    <p>{t('保留未选中的生成卡、历史和其他位置的文件使用。')}</p>
  </>
}
