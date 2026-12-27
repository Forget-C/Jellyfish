import { useState } from 'react'
import { Checkbox, Flex, Select } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { ReferenceDesignField, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { designSummarySourceLabel } from './designSummarySource'
import type { ProductionContext } from './GenerationControl'
import { ImageCardPreview } from './ImageContentCardSummary'
import { officialPositions, positionText } from './ShotPositions'
import { presentationShots } from './shotPresentation'

const scopes = ['当前镜头', '当前场次', '指定镜头', '全画布'] as const

/** 范围和游标仅属于当前浏览，不回写画布选区、顺序或选片。 */
export function ShotPreview({ canvas, selectedCards, catalog, outputs }: Pick<ProductionContext, 'canvas' | 'catalog' | 'outputs'> & {
  selectedCards: string[]
}) {
  const t = useUiText()
  const shots = presentationShots(canvas)
  const [scope, setScope] = useState<typeof scopes[number]>('当前镜头')
  const [cursor, setCursor] = useState(() => selectedCards.find(id => shots.some(shot => shot.id === id)))
  const [specified, setSpecified] = useState<string[]>([])
  const current = shots.find(shot => shot.id === cursor) ?? shots[0]
  const index = new Map(canvas.storyboard?.shots.map(row => [row.card_id, row]))
  const sceneOf = (shot: ShotDesignCard) => canvas.storyboard?.scenes?.find(scene =>
    scene.shot_ids.includes(index.get(shot.id)?.shot_id ?? shot.shot_id ?? shot.id))
  const title = (shot: ShotDesignCard) => canvas.display_titles?.['card:' + shot.id] || shot.name || shot.id
  const scene = sceneOf(current)
  const visible = shots.filter(shot => scope === '全画布' || (scope === '指定镜头' ? specified.includes(shot.id)
    : scope === '当前场次' && scene ? sceneOf(shot) === scene : shot === current))
  const definitions = Object.fromEntries((catalog?.cards ?? []).map(card => [card.type, card]))
  return <Flex vertical gap="small" role="region" aria-label={t('设计预览')} style={{ overflowY: 'auto', overflowWrap: 'anywhere' }}>
    <Flex wrap gap="small">
      {scopes.map(item => <Button key={item} size="small" aria-pressed={item === scope}
        disabled={item === '当前场次' && !scene} onClick={() => setScope(item)}>{t(item)}</Button>)}
    </Flex>
    {scope === '指定镜头' ? <Checkbox.Group value={specified} onChange={setSpecified}
      options={shots.map(shot => ({ value: shot.id, label: title(shot) }))} />
      : scope !== '全画布' && <Select aria-label={t('预览镜头')} value={current.id}
        options={shots.map((shot, i) => ({ value: shot.id, label: [i + 1, sceneOf(shot)?.title, title(shot)].filter(Boolean).join(' · ') }))}
        onChange={id => { setCursor(id); if (!sceneOf(shots.find(shot => shot.id === id)!)) setScope('当前镜头') }} />}
    {visible.map(shot => {
      const sourceName = designSummarySourceLabel(canvas, shot.id, definitions, outputs)
      const text = (field?: ReferenceDesignField) => field?.document
        ? field.document.segments?.map(part => part.kind === 'text' ? part.text : '@' + sourceName(part.source)).join('') : field?.text
      const positions = officialPositions(shot)
      const seconds = index.get(shot.id)?.estimated_seconds
      return <article key={shot.id} style={{ whiteSpace: 'pre-wrap' }}>
        <small>{sceneOf(shot)?.title || t('无场次')} · {t('镜号')} {shots.indexOf(shot) + 1}</small>
        <h4>{title(shot)}</h4>
        <div>{text(shot.narrative_role)}</div>
        <div>{text(shot.visible_result) || t('未填写描述')}</div>
        <div>{t('对白与声音')} · {text(shot.sound) || t('尚未填写')}</div>
        <div>{t('预计时长')} · {text(shot.estimated_duration) || (typeof seconds === 'number' ? seconds + ' s' : t('待定'))}</div>
        {!positions.length && <small>{t('未选片')}</small>}
        {positions.map(item => <div key={item.position_id}>
          <small>{[positionText(t, item), item.intent, item.start, item.end, item.handoff,
            item.selection ? t('已选用') : t('未选片')].filter(Boolean).join(' · ')}</small>
          {item.selection?.modality === 'image' && <ImageCardPreview fileId={item.selection.file_id}
            alt={positionText(t, item)} style={{ display: 'block', width: '100%', height: 'auto', maxHeight: 240, objectFit: 'contain' }} />}
        </div>)}
      </article>
    })}
  </Flex>
}
