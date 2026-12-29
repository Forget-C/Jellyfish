import { ShotArrangement } from './ShotArrangement'
import { useState } from 'react'
import { Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { CanvasCatalog, CanvasDocument, CanvasSnapshot, ShotDesignCard, CanvasProductionPosition, ShotSelection } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { arrangedPositions, officialPositions, positionText } from './ShotPositions'
import { createCanvasOperations } from './canvasOperations'
import { createGraphRules } from './graphRules'
import { ShotReferenceChange } from './ShotReferenceChange'
import { ShotComparison } from './ShotComparison'

type Position = ReturnType<typeof arrangedPositions>[number]

/** 只按受理归属和结果序号取候选，文件分页与当前生成卡不参与匹配。 */
export function candidates(doc: CanvasDocument, shot: ShotDesignCard, item: Position, runs: CanvasSnapshot['runs']) {
  const choices: ShotSelection[] = []
  const alternative = shot.alternatives?.[item.alternative - 1]?.alternative_id
  for (const run of runs) {
    const place = run.production
    if (place?.shot_card_id !== shot.id || (place.shot_id ?? shot.id) !== (shot.shot_id ?? shot.id)
      || place.position_id !== item.position_id || place.purpose !== item.purpose
      || (place.alternative_id ?? undefined) !== alternative) continue
    for (const node of run.nodes) {
      const complete = node.status === 'succeeded' && node.result_set_id
      const partial = node.status === 'failed' || node.status === 'cancelled'
      for (const output of node.outputs) {
        if (!complete && !(partial && output.modality === 'image')) continue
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

export function selectPosition(doc: CanvasDocument, shot: ShotDesignCard, item: Position, selection?: ShotSelection) {
  const update = (p: CanvasProductionPosition) => p.position_id === item.position_id ? { ...p, selection } : p
  return { ...doc, cards: doc.cards?.map(card => card.id !== shot.id ? card : {
    ...shot, production_positions: shot.production_positions?.map(update),
    alternatives: shot.alternatives?.map(plan => ({ ...plan, production_positions: plan.production_positions?.map(update) })),
  }) }
}

function OfficialArrangement({ shot, apply }: { shot: ShotDesignCard; apply?: (shot: ShotDesignCard) => void }) {
  const t = useUiText()
  const [review, setReview] = useState<{ id: string; original: ShotDesignCard }>()
  const plans = shot.alternatives ?? []
  if (!plans.length) return null
  const current = officialPositions(shot)
  const target = review?.original === shot && plans.find(plan => plan.alternative_id === review.id)
  const next = target && { ...shot, alternatives: plans.map(plan =>
    JSON.stringify(plan.replaces) === JSON.stringify(target.replaces)
      ? { ...plan, is_official: plan === target && !target.is_official } : plan) }
  const segments = shot.production_positions?.filter(item => item.purpose === 'segment') ?? []
  const number = (id: string) => segments.findIndex(item => item.position_id === id) + 1
  const range = (ids: string | string[]) => typeof ids === 'string' ? t('整镜') :
    t('片段') + ' ' + number(ids[0]) + (ids.length > 1 ? '–' + number(ids[ids.length - 1]) : '')
  const describe = (items: Position[]) => items.map(item => <div key={item.position_id}>
    {positionText(t, item)} · {item.start || '…'} → {item.end || '…'} {item.handoff} · {item.selection
      ? item.selection.card_id + ' · ' + item.selection.file_id.slice(0, 8) : t('未选片')}
  </div>)
  return <Flex vertical gap={6}>
    <strong>{t('正式顺序')} · {current.map(item => positionText(t, item)).join(' → ')}</strong>
    {apply && target && next ? <section aria-label={t('核对切换')}>
      <strong>{t('替代范围')} · {range(target.replaces)}</strong>
      <div>{t('切换前')}</div>{describe(current)}
      <div>{t('切换后')}</div>{describe(officialPositions(next))}
      <p>{t('只改变正式顺序和默认制作范围，保留两边选片，不重新生成。')}</p>
      <Flex wrap gap={4}>
        <Button size="small" onClick={() => setReview(undefined)}>{t('取消切换')}</Button>
        <Button size="small" onClick={() => { apply(next); setReview(undefined) }}>{t('确认切换')}</Button>
      </Flex>
    </section> : apply && plans.map((plan, index) => <Flex wrap gap={4} key={plan.alternative_id}>
      <span>{t('备选')} {index + 1} · {range(plan.replaces)}</span>
      <Button size="small" disabled={!plan.production_positions?.length}
        onClick={() => setReview({ id: plan.alternative_id, original: shot })}>
        {plan.is_official ? t('切回原拍法') : t('切换为备选 {{number}}', { number: index + 1 })}
      </Button>
    </Flex>)}
  </Flex>
}

export function ShotSelections({ revision, catalog, canvas, shots, runs, outputs, onChange, onLocate }: {
  revision?: number
  catalog?: CanvasCatalog
  outputs?: CanvasSnapshot['current_outputs']
  onLocate: (id: string) => void
  canvas: CanvasDocument; shots: ShotDesignCard[]; runs: CanvasSnapshot['runs']; onChange?: (doc: CanvasDocument | ((current: CanvasDocument) => CanvasDocument)) => void
}) {
  const t = useUiText()
  const [preview, setPreview] = useState<{ shotId: string; positionId: string; pick: ShotSelection; other?: ShotSelection; key: string }>()
  const label = (pick: ShotSelection) => pick.card_id + ' · ' + (typeof pick.position !== 'number'
    ? t('外部成果') : t('结果 {{index}}', { index: pick.position + 1 }))
  return <div className="generation-files-list">
    {shots.map((shot, index) => <section key={shot.id}>
      <h4>{canvas.display_titles?.['card:' + shot.id] || shot.name || shot.id}</h4>
      {onChange && <ShotArrangement canvas={canvas} shots={shots} index={index} apply={onChange} />}
      <OfficialArrangement shot={shot} apply={onChange && (next => onChange({
        ...canvas, cards: canvas.cards?.map(card => card.id === shot.id ? next : card),
      }))} />
      {arrangedPositions(shot).map(item => {
        if (['audio', 'black', 'post', 'note'].includes(item.purpose)) return null
        const pick = item.selection
        const active = preview?.shotId === shot.id && preview.positionId === item.position_id ? preview : undefined
        const show = (pick: ShotSelection) => setPreview({
          shotId: shot.id, positionId: item.position_id, pick, key: crypto.randomUUID(),
        })
        const actions = (choice: ShotSelection) => <>
          <Button size="small" onClick={() => show(choice)}>{t('试看')} · {choice.file_id.slice(0, 8)}</Button>
          {active && active.pick.file_id !== choice.file_id && active.pick.modality === choice.modality &&
            <Button size="small" onClick={() => setPreview({ ...active, other: choice })}>
              {t('对比')} · {choice.file_id.slice(0, 8)}
            </Button>}
        </>
        const select = (doc: CanvasDocument, selection?: ShotSelection) => selectPosition(doc, shot, item, selection)
        const choose = (selection?: ShotSelection) => {
          if (active) setPreview(undefined)
          onChange?.(select(canvas, selection))
        }
        return <Flex vertical gap={6} key={item.position_id}>
          <strong>{positionText(t, item)} · {pick ? t('已选用') + ' ' + label(pick) : t('未选片')}</strong>
          {active && <>
            <div style={{ display: 'flex', gap: 6 }} key={active.key} onPlayCapture={event => {
              event.currentTarget.querySelectorAll('video').forEach(video => { if (video !== event.target) video.pause() })
            }}>
              {[active.pick, active.other].map(choice => choice && <ShotComparison revision={revision} key={choice.file_id}
                shot={shot} outputs={outputs} pick={choice} label={label(choice)} canvas={canvas} runs={runs} onChange={onChange}
                latest={!!outputs?.[choice.card_id]?.some(output => output.file_id === choice.file_id)} />)}
            </div>
            <Button size="small" onClick={() => setPreview(undefined)}>{t('结束试看')}</Button>
          </>}
          {pick && <Flex wrap gap={4}>
            <Button size="small" onClick={() => onLocate(shot.id)}>{t('定位镜头')}</Button>
            {actions(pick)}
            <Button size="small" disabled={!onChange} onClick={() => choose()}>{t('取消选片')}</Button>
          </Flex>}
          {candidates(canvas, shot, item, runs).map(choice => {
            if (pick?.file_id === choice.file_id && pick.card_id === choice.card_id && pick.run_id === choice.run_id
              && pick.position === choice.position) return null
            return <Flex wrap gap={4} key={JSON.stringify(choice)}>
              {actions(choice)}
              <Button size="small" disabled={!onChange} onClick={() => choose(choice)}>
                {t(pick ? '替换为 {{name}}' : '选用 {{name}}', { name: label(choice) })}
              </Button>
              {onChange && catalog && pick?.modality === 'video' && choice.modality === 'video' && <ShotReferenceChange
                canvas={canvas} runs={runs} pick={pick} choice={choice} apply={update => onChange(current => {
                  const next = update(current)
                  // 同一步补齐固定图连线与端口顺序，避免画布自动整理再占一个撤销步骤。
                  return next === current ? current : createCanvasOperations(createGraphRules(catalog)).clean(select(next, choice))
                })} />}
            </Flex>
          })}
        </Flex>
      })}
    </section>)}
  </div>
}
