import { useCallback, useEffect, useState } from 'react'
import { Checkbox, Flex, Select } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { ReferenceDesignField, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { designSummarySourceLabel } from './designSummarySource'
import type { ProductionContext } from './GenerationControl'
import { ImageCardPreview } from './ImageContentCardSummary'
import { officialPositions, positionText } from './ShotPositions'
import { buildFileDownloadUrl } from '../assets/utils'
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
  const playlist = visible.flatMap(shot => {
    const positions = officialPositions(shot)
    const estimate = shot.estimated_duration
    const text = estimate?.document?.segments?.map(part => part.kind === 'text' ? part.text : '@').join('') ?? estimate?.text
    const seconds = text?.trim() ? Number(text.trim().match(/^(\d+(?:\.\d+)?)\s*(?:秒|s)?$/i)?.[1])
      : index.get(shot.id)?.estimated_seconds
    // 空镜头也占据一个播放位置，禁止直接跳到下一镜。
    return (positions.length ? positions : [undefined]).map(item => ({
      shotId: shot.id, title: title(shot), item, seconds: item?.use_seconds ?? seconds,
    }))
  })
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
    {!!playlist.length && <ShotPlayback key={JSON.stringify(playlist)} playlist={playlist} />}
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

type PlaybackEntry = {
  title: string
  item?: ReturnType<typeof officialPositions>[number]
  seconds?: number | null
}

function ShotPlayback({ playlist }: { playlist: PlaybackEntry[] }) {
  const t = useUiText()
  const [cursor, setCursor] = useState<number>()
  const advance = useCallback(() => setCursor(index => index === undefined ? undefined : index + 1), [])
  if (cursor === undefined) return <Button onClick={() => setCursor(0)}>{t('正式连播')}</Button>
  return <Flex vertical gap="small" role="region" aria-label={t('实际成果')}>
    <Button size="small" onClick={() => setCursor(undefined)}>{t('返回设计预览')}</Button>
    {playlist[cursor] ? <PlaybackMedia key={cursor} entry={playlist[cursor]} advance={advance} />
      : <span role="status">{t('连播结束')}</span>}
  </Flex>
}

function PlaybackMedia({ entry: { title, item, seconds }, advance }: { entry: PlaybackEntry; advance: () => void }) {
  const t = useUiText()
  const pick = item?.selection
  const [url] = useState(() => pick ? buildFileDownloadUrl(pick.file_id) + '?preview=' + crypto.randomUUID() : undefined)
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [duration, setDuration] = useState(0)
  const timed = seconds && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
  useEffect(() => {
    if (!loaded || !timed || failed) return
    const timer = window.setTimeout(advance, timed * 1000)
    return () => window.clearTimeout(timer)
  }, [loaded, timed, failed, advance])
  return <>
    <strong>{[title, item && positionText(t, item), pick?.card_id || t('未选片')].filter(Boolean).join(' · ')}</strong>
    {pick && <small>{t('预计时长')} · {timed ? timed + ' s' : t('待定')}
      {duration > 0 && ' · ' + t('实长') + ' · ' + duration.toFixed(2) + ' s'}</small>}
    {failed ? <span role="status">{t('选片原件读取失败')}</span> : pick && (pick.modality === 'image'
      ? <img src={url} alt={title} style={{ width: '100%', maxHeight: 300, objectFit: 'contain' }}
        onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
      : <video src={url} controls playsInline autoPlay style={{ width: '100%', maxHeight: 300 }}
        onDurationChange={event => setDuration(event.currentTarget.duration)}
        onEnded={advance} onError={() => setFailed(true)} />)}
  </>
}
