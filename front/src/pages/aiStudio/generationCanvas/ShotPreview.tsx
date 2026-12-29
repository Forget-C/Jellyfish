import { useCanvasPreference } from './useCanvasPreference'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Checkbox, Flex, Select } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { ReferenceDesignField, ShotDesignCard, ShotSelection } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { designSummarySourceLabel } from './designSummarySource'
import type { ProductionContext } from './GenerationControl'
import { ImageCardPreview } from './ImageContentCardSummary'
import { arrangedPositions, officialPositions, positionText } from './ShotPositions'
import { buildFileDownloadUrl } from '../assets/utils'
import { candidates } from './ShotSelections'
import { presentationShots, shotScenes } from './shotPresentation'

type Thumbnails = { thumbnails: Map<string, string | undefined> }

const scopes = ['当前镜头', '当前场次', '指定镜头', '全画布'] as const

/** 范围和游标仅属于当前浏览，不回写画布选区、顺序或选片。 */
export function ShotPreview({ selectionReloadCount, thumbnails, runs, canvas, selectedCards, catalog, outputs }: Pick<ProductionContext, 'canvas' | 'catalog' | 'outputs' | 'runs'> & Thumbnails & {
  selectionReloadCount: number
  selectedCards: string[]
}) {
  const t = useUiText()
  const shots = presentationShots(canvas)
  const [scope, setScope] = useState<typeof scopes[number]>('当前镜头')
  const [cursor, setCursor] = useCanvasPreference(canvas, 'shot', selectedCards.find(id => shots.some(shot => shot.id === id)),
    value => shots.some(shot => shot.id === value))
  const [specified, setSpecified] = useState<string[]>([])
  const current = shots.find(shot => shot.id === cursor) ?? shots[0]
  const index = new Map(canvas.storyboard?.shots.map(row => [row.card_id, row]))
  const scenes = new Map(shots.map(shot => [shot.id, shotScenes(canvas, shot, t)]))
  const sceneTitle = (shot: ShotDesignCard) => scenes.get(shot.id)?.map(scene => scene.title).join(' / ')
  const title = (shot: ShotDesignCard) => canvas.display_titles?.['card:' + shot.id] || shot.name || shot.id
  const scene = scenes.get(current.id)?.[0]
  const visible = shots.filter(shot => scope === '全画布' || (scope === '指定镜头' ? specified.includes(shot.id)
    : scope === '当前场次' && scene ? scenes.get(shot.id)?.some(item => item.scene_id === scene.scene_id) : shot === current))
  const playlist = visible.flatMap(shot => {
    const positions = officialPositions(shot)
    const estimate = shot.estimated_duration
    const text = estimate?.document?.segments?.map(part => part.kind === 'text' ? part.text : '@').join('') ?? estimate?.text
    const seconds = text?.trim() ? Number(text.trim().match(/^(\d+(?:\.\d+)?)\s*(?:秒|s)?$/i)?.[1])
      : index.get(shot.id)?.estimated_seconds
    // 空镜头也占据一个播放位置，禁止直接跳到下一镜。
    return (positions.length ? positions : [undefined]).map(item => ({
      shot, title: title(shot), item, seconds,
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
        options={shots.map((shot, i) => ({ value: shot.id, label: [i + 1, sceneTitle(shot), title(shot)].filter(Boolean).join(' · ') }))}
        onChange={id => { setCursor(id); if (!scenes.get(id)?.length) setScope('当前镜头') }} />}
    {!!playlist.length && <ShotPlayback key={JSON.stringify(playlist.map(({ shot, item }) => [shot.id, item?.position_id, item?.alternative]))}
      selectionReloadCount={selectionReloadCount} playlist={playlist} thumbnails={thumbnails} canvas={canvas} runs={runs} />}
    {visible.map(shot => {
      const sourceName = designSummarySourceLabel(canvas, shot.id, definitions, outputs)
      const text = (field?: ReferenceDesignField) => field?.document
        ? field.document.segments?.map(part => part.kind === 'text' ? part.text : '@' + sourceName(part.source)).join('') : field?.text
      const positions = officialPositions(shot)
      const seconds = index.get(shot.id)?.estimated_seconds
      return <article key={shot.id} style={{ whiteSpace: 'pre-wrap' }}>
        <small>{sceneTitle(shot) || t('无场次')} · {t('镜号')} {shots.indexOf(shot) + 1}</small>
        <h4>{title(shot)}</h4>
        <div>{text(shot.narrative_role)}</div>
        <div>{text(shot.visible_result) || t('未填写描述')}</div>
        <div>{t('对白与声音')} · {text(shot.sound) || t('尚未填写')}</div>
        <div>{t('预计时长')} · {text(shot.estimated_duration) || (typeof seconds === 'number' ? seconds + ' s' : t('待定'))}</div>
        {!positions.length && <small>{t('未选片')}</small>}
        {positions.map(item => <div key={item.position_id}>
          <small>{[positionText(t, item), item.intent, item.start, item.end, item.handoff,
            item.selection ? t('已选用') : candidates(canvas, shot, item, runs).length
              ? t('有成果未选片') : t('未选片')].filter(Boolean).join(' · ')}</small>
          {item.selection?.modality === 'image' && <ImageCardPreview fileId={item.selection.file_id}
            alt={positionText(t, item)} style={{ display: 'block', width: '100%', height: 'auto', maxHeight: 240, objectFit: 'contain' }} />}
        </div>)}
      </article>
    })}
  </Flex>
}

type PlaybackEntry = {
  shot: ShotDesignCard
  title: string
  item?: ReturnType<typeof officialPositions>[number]
  seconds?: number | null
}

function ShotPlayback({ selectionReloadCount, thumbnails, playlist, canvas, runs }: Pick<ProductionContext, 'canvas' | 'runs'> & Thumbnails & { selectionReloadCount: number; playlist: PlaybackEntry[] }) {
  const t = useUiText()
  const region = useRef<HTMLDivElement>(null)
  const [large, setLarge] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const sync = () => setFullscreen(!!region.current && document.fullscreenElement === region.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const [active, setActive] = useState(false)
  const [order, setOrder] = useState(() => [...new Set(playlist.map(entry => entry.shot.id))])
  // 只记住单镜头的正式位置。队列内的临时调序、试看素材和播放状态不进入缓存。
  const [segment, setSegment] = useCanvasPreference<string | undefined>(canvas, 'segment:' + playlist[0].shot.id,
    undefined, value => typeof value === 'string')
  const [cursor, setCursor] = useState(() => order.length === 1
    ? Math.max(0, playlist.findIndex(row => row.item?.position_id === segment)) : 0)
  const [trial, setTrial] = useState<{ pick: ShotSelection; item: NonNullable<PlaybackEntry['item']> }>()
  const [playing, setPlaying] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setTrial(undefined)
    setFailed(false)
  }, [selectionReloadCount])
  const entries = order.flatMap(id => playlist.filter(entry => entry.shot.id === id))
  const entry = entries[cursor]
  const position = entry?.item?.position_id
  useEffect(() => {
    if (active && order.length === 1 && position) setSegment(position)
  }, [active, order.length, position, setSegment])
  const shotIndex = entry ? order.indexOf(entry.shot.id) : -1
  const first = (index: number) => entries.findIndex(row => row.shot.id === order[index])
  const pick = trial?.pick ?? entry?.item?.selection
  const gap = !pick || failed
  const move = useCallback((target: number, play: boolean) => {
    setTrial(undefined)
    setFailed(false)
    setPlaying(play)
    setCursor(target)
  }, [])
  const advance = useCallback(() => move(cursor + 1, true), [cursor, move])
  if (!active) return <Button onClick={() => setActive(true)}>{t('正式连播')}</Button>
  const shift = (offset: number) => {
    const next = [...order]
    next.splice(shotIndex, 1)
    next.splice(shotIndex + offset, 0, entry.shot.id)
    setOrder(next)
    setCursor(cursor + (offset > 0 ? 1 : -1) * entries.filter(row => row.shot.id === order[shotIndex + offset]).length)
  }
  // 其他拍法可以逐段试看，离开该位置时仍按正式队列前进。
  const options = entry ? arrangedPositions(entry.shot).flatMap(item => {
    const here = item.alternative === entry.item?.alternative && item.position_id === entry.item.position_id
    if (!here && playlist.some(row => row.shot === entry.shot && row.item?.alternative === item.alternative
      && row.item.position_id === item.position_id)) return []
    return candidates(canvas, entry.shot, item, runs)
      .filter(choice => !here || choice.file_id !== item.selection?.file_id)
      .map(choice => ({ pick: choice, item, here }))
  }) : []
  const toggle = () => {
    const video = region.current?.querySelector('video')
    if (!video) setPlaying(!playing)
    else if (video.paused) void video.play().catch(() => { if (video.isConnected) setPlaying(false) })
    else video.pause()
  }
  return <Flex ref={region} tabIndex={0} className="shot-playback" data-large={large}
    vertical gap="small" role="region" aria-label={t('实际成果')}
    onKeyDown={event => {
      if (event.altKey || event.metaKey || event.ctrlKey ||
        (event.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return
      if (event.key === ' ' && event.target === event.currentTarget && entry && !gap) {
        if (!event.repeat) toggle()
      } else if (entry && event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        const target = first(shotIndex + (event.key === 'ArrowLeft' ? -1 : 1))
        if (target >= 0) {
          region.current?.focus()
          move(target, !gap && playing)
        }
      } else return
      event.preventDefault()
      event.stopPropagation()
    }}>
    <Flex wrap gap={4}>
      {!fullscreen && <Button onClick={() => { setLarge(!large); region.current?.focus() }}>
        {large ? t('收起预览') : t('放大预览')}</Button>}
      {document.fullscreenEnabled && <Button onClick={() => {
        if (fullscreen) void document.exitFullscreen()
        else void region.current?.requestFullscreen().catch(() => setLarge(true))
        region.current?.focus()
      }}>{fullscreen ? t('退出全屏') : t('全屏')}</Button>}
      <Button size="small" onClick={() => {
        move(0, true)
        setOrder([...new Set(playlist.map(row => row.shot.id))])
        if (fullscreen) void document.exitFullscreen()
        setLarge(false)
        setActive(false)
      }}>{t('返回设计预览')}</Button>
    </Flex>
    <small>{t('聚焦播放器后按空格播放或暂停，Shift + ← / → 切镜')}</small>
    {entry ? <>
      {pick && pick.modality !== 'image' && !failed && <Button onClick={toggle}>
        {playing ? t('暂停连播') : t('继续连播')}</Button>}
      <PlaybackMedia key={JSON.stringify([entry.shot.id, entry.item?.position_id, pick?.file_id])}
        entry={{ ...entry, item: trial?.item ?? entry.item }} pick={pick} playing={playing} setPlaying={setPlaying} failed={failed}
        fail={() => { setFailed(true); setPlaying(false) }} advance={advance} />
      <Flex wrap gap={4}>
        {([-1, 1] as const).map(offset => <Button size="small" key={offset} disabled={first(shotIndex + offset) < 0}
          onClick={() => move(first(shotIndex + offset), !gap && playing)}>{offset < 0 ? t('上一镜') : t('下一镜')}</Button>)}
        {([-1, 1] as const).map(offset => <Button size="small" key={'segment' + offset}
          disabled={entries[cursor + offset]?.shot !== entry.shot}
          onClick={() => move(cursor + offset, !gap && playing)}>{offset < 0 ? t('上一段') : t('下一段')}</Button>)}
        {gap && <Button size="small" onClick={advance}>{t('临时跳过')}</Button>}
        {options.map((choice, i) => <Button key={i} size="small" aria-pressed={trial?.pick.file_id === choice.pick.file_id}
          onClick={() => { setTrial(choice); setFailed(false); setPlaying(!gap && playing) }}>
          {thumbnails.get(choice.pick.file_id) && <img loading="lazy" width={36} height={24} alt=""
            src={thumbnails.get(choice.pick.file_id)} style={{ objectFit: 'contain' }} />}
          {t('试看')} · {!choice.here && positionText(t, choice.item) + ' · '}{choice.pick.file_id.slice(0, 8)}</Button>)}
        {trial && <Button size="small" onClick={() => move(cursor, !gap && playing)}>{t('返回已选')}</Button>}
      </Flex>
      <small>{t('临时顺序，正式调序请编辑画布')} · {order.map((_, i) => entries[first(i)].title).join(' → ')}</small>
      <Flex wrap gap={4}>
        <Button size="small" disabled={!shotIndex} onClick={() => shift(-1)}>{t('临时前移一镜')}</Button>
        <Button size="small" disabled={shotIndex === order.length - 1} onClick={() => shift(1)}>{t('临时后移一镜')}</Button>
      </Flex>
    </> : <span role="status">{t('连播结束')}</span>}
  </Flex>
}

function PlaybackMedia({ entry: { title, item, seconds }, pick, playing, setPlaying, failed, fail, advance }: {
  entry: PlaybackEntry
  pick?: ShotSelection | null
  playing: boolean
  setPlaying: (value: boolean) => void
  failed: boolean
  fail: () => void
  advance: () => void
}) {
  const t = useUiText()
  const currentVideo = useRef<HTMLVideoElement | null>(null)
  // DOM 移除后仍可能继续播放，换源前立即停止解码和下载。
  const attach = useCallback((video: HTMLVideoElement | null) => {
    const previous = currentVideo.current
    if (previous && previous !== video) {
      previous.pause()
      previous.removeAttribute('src')
      previous.load()
    }
    currentVideo.current = video
  }, [])
  const [url] = useState(() => pick ? buildFileDownloadUrl(pick.file_id) + '?preview=' + crypto.randomUUID() : undefined)
  const [loaded, setLoaded] = useState(false)
  const [duration, setDuration] = useState(0)
  const estimate = item?.use_seconds ?? seconds
  const timed = estimate && Number.isFinite(estimate) && estimate > 0 ? estimate : undefined
  useEffect(() => {
    if (!playing || !loaded || !timed || failed) return
    const timer = window.setTimeout(advance, timed * 1000)
    return () => window.clearTimeout(timer)
  }, [playing, loaded, timed, failed, advance])
  return <>
    <strong>{[title, item && positionText(t, item), pick?.card_id || t('未选片')].filter(Boolean).join(' · ')}</strong>
    {pick && <small>{t('预计时长')} · {timed ? timed + ' s' : t('待定')}
      {duration > 0 && ' · ' + t('实长') + ' · ' + duration.toFixed(2) + ' s'}</small>}
    {pick?.modality === 'image' && timed && !failed && <Button size="small" onClick={() => setPlaying(!playing)}>
      {playing ? t('暂停连播') : t('继续连播')}</Button>}
    {failed ? <span role="status">{t('选片原件读取失败')}</span> : pick && (pick.modality === 'image'
      ? <img src={url} alt={title} style={{ width: '100%', maxHeight: 300, objectFit: 'contain' }}
        onLoad={() => setLoaded(true)} onError={fail} />
      : <video ref={attach} src={url} controls playsInline autoPlay={playing} onPlay={() => setPlaying(true)}
        onPause={event => { if (!event.currentTarget.ended) setPlaying(false) }} style={{ width: '100%', maxHeight: 300 }}
        onDurationChange={event => setDuration(event.currentTarget.duration)}
        onEnded={advance} onError={fail} />)}
  </>
}
