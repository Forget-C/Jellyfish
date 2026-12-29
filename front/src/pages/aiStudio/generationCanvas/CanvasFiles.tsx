import { useCanvasPreference } from './useCanvasPreference'
import { presentationShots } from './shotPresentation'
import { ShotOriginals } from './ShotOriginals'
import { useDrawerLocation } from './useDrawerLocation'
import { ShotHandoff } from './ShotHandoff'
import { ShotPreview } from './ShotPreview'
import { Fragment, useImperativeHandle, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Empty, Select, Spin } from 'antd'
import { ControlOutlined, ArrowLeftOutlined, FileImageOutlined, FolderOpenOutlined, PlayCircleOutlined, SoundOutlined } from '@ant-design/icons'
import { currentLanguage } from '../../../i18n'
import { useUiText } from '../../../uiText'
import { WorkbenchButton as Button, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDetails } from '../../../components/workbench/WorkbenchDetails'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasFilePage, CanvasFileRead, CanvasFileSource, FileType, ShotDesignCard } from '../../../services/generated'
import { buildFileDownloadUrl, resolveAssetUrl } from '../assets/utils'
import { CanvasFileExportActions, CanvasFileSelection, useCanvasFileExport } from './CanvasFileExport'
import { FileOwnership } from '../files/components/FileOwnership'
import { CanvasFileUsages } from './CanvasFileUsages'
import { ImageCardPreview } from './ImageContentCardSummary'
import { PlaybackContent } from './MediaContentEditor'
import { arrangedPositions, officialPositions, positionLabels, positionText } from './ShotPositions'
import { ShotSelections } from './ShotSelections'
import { ResultExtraction } from './ResultExtraction'
import { GenerationControl, controlFilters, type ProductionContext } from './GenerationControl'

type UsageStatus = 'in_use' | 'unused'

const mediaLabels = { image: '图片', video: '视频', audio: '音频' } as const
const mediaIcons = { image: FileImageOutlined, video: PlayCircleOutlined, audio: SoundOutlined }

function formalSelections(canvas: ProductionContext['canvas']) {
  return JSON.stringify(presentationShots(canvas).flatMap(shot =>
    officialPositions(shot).map(item => [shot.id, item.position_id, item.alternative, item.selection])))
}

/** 运行事件只报告发布。查看成果期间另读正式选择，不自动替换当前操作的文档。 */
function ShotUpdates({ projectId, canvas, revision, runs, refresh, blocked, warning }: {
  projectId: string; canvas: ProductionContext['canvas']; revision?: number
  runs: ProductionContext['runs']; refresh: () => Promise<void>; blocked?: string; warning?: string
}) {
  const t = useUiText()
  const [seen] = useState(() => new Set(runs.flatMap(run => run.nodes.map(node => node.result_set_id))))
  const published = runs.some(run => run.nodes.some(node => node.result_set_id && !seen.has(node.result_set_id)
    && node.outputs.some(output => output.file_id)))
  const [confirming, setConfirming] = useState(false)
  const [changed, setChanged] = useState(false)
  const local = formalSelections(canvas)
  const canvasId = canvas.id
  useEffect(() => {
    let stopped = false
    let timer: number
    const check = async () => {
      try {
        const { data } = await Canvases.canvasGet({ projectId, canvasId })
        if (!stopped && data && revision !== undefined) {
          setChanged(data.revision > revision && formalSelections(data.document) !== local)
        }
      } catch { /* 保留上次核对结果，下一轮重试。 */ }
      if (!stopped) timer = window.setTimeout(check, 4000)
    }
    void check()
    return () => { stopped = true; clearTimeout(timer) }
  }, [projectId, canvasId, revision, local])
  return published || changed ? <div role="status">
    {published && <span>{t('有新成果')}</span>}
    {changed && <> <span>{t('正式选片已更新')}</span> {blocked && <small>{blocked}</small>}
      {warning && confirming && !blocked ? <>
        <span>{warning}</span>
        <Button size="small" onClick={() => setConfirming(false)}>{t('取消切换')}</Button>
        <Button size="small" onClick={refresh}>{t('清空并切换')}</Button>
      </> : <Button size="small" disabled={!!blocked}
        onClick={() => warning ? setConfirming(true) : refresh()}>{t('返回最新正式选片')}</Button>}</>}
  </div> : null
}

export function CanvasFiles({ controlRef, selectedCards, canvas, onChange, projectId, chapterId, savedRevision, publication, refreshSelections, selectionBlocked, onLocate, onInspect, onRun, ...context }: ProductionContext & {
  controlRef: React.Ref<() => void>
  selectedCards: string[]
  onChange?: (doc: ProductionContext['canvas'] | ((current: ProductionContext['canvas']) => ProductionContext['canvas'])) => void
  projectId: string
  chapterId?: string
  savedRevision: number | undefined
  selectionBlocked?: string
  refreshSelections: () => Promise<boolean>
  publication: string
  onRun: (id: string) => void
  onInspect: (id: string) => void
}) {
  const canvasId = canvas.id
  const uiText = useUiText()
  const exportState = useCanvasFileExport(canvasId, projectId)
  const [view, setView] = useState<'control' | 'files'>()
  const [handoff, setHandoff] = useState<string>()
  const [expanded, setExpanded] = useCanvasPreference<string[]>(canvas, 'expanded', [],
    value => Array.isArray(value) && value.every(id => typeof id === 'string'))
  const [filter, setFilter] = useCanvasPreference(canvas, 'control-filter', '全部', value => controlFilters.includes(value))
  const [checked, setChecked] = useState<string[]>([])
  useEffect(() => {
    const media = new Set(canvas.cards?.filter(card => card.type === 'model.image' || card.type === 'model.video').map(card => card.id))
    setChecked(ids => ids.every(id => media.has(id)) ? ids : ids.filter(id => media.has(id)))
  }, [canvas.cards])
  const trigger = useRef<HTMLElement>()
  const controlScroll = useRef(0)
  const [offset, setOffset] = useCanvasPreference(canvas, 'files-scroll', { queryKey: '', top: 0 },
    value => typeof value?.queryKey === 'string' && Number.isFinite(value.top) && value.top >= 0)
  const fileScroll = useRef(offset)
  const fileList = useRef<HTMLUListElement>(null)
  const open = view === 'files'
  const control = view === 'control'
  const [overlay, setOverlay] = useState<'design' | 'originals'>()
  const [selectionReloadCount, setSelectionReloadCount] = useState(0)
  const design = overlay === 'design'
  const [picking, setPicking] = useState(false)
  const [grouped, setGrouped] = useCanvasPreference(canvas, 'grouped', false, value => typeof value === 'boolean')
  const shots = (canvas.cards ?? []).filter((card): card is ShotDesignCard => card.type === 'direction.shot')
  const shotTitle = (shot: ShotDesignCard) => canvas.display_titles?.['card:' + shot.id] || shot.name || shot.id
  const [mediaType, setMediaType] = useCanvasPreference<FileType | undefined>(canvas, 'media', undefined,
    value => !!value && Object.keys(mediaLabels).includes(value))
  const [sourceCardId, setSourceCardId] = useCanvasPreference<string | undefined>(canvas, 'source', undefined,
    value => !!canvas.cards?.some(card => card.id === value))
  const [usageStatus, setUsageStatus] = useCanvasPreference<UsageStatus | undefined>(canvas, 'usage', undefined,
    value => value === 'in_use' || value === 'unused')
  const [page, setPage] = useCanvasPreference(canvas, 'page', 1, value => Number.isSafeInteger(value) && value > 0)
  const [result, setResult] = useState<{ key: string; data: CanvasFilePage }>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<CanvasFileRead>()
  const previewTrigger = useRef<HTMLElement>()
  const previewArea = useRef<HTMLElement>(null)
  const listArea = useRef<HTMLElement>(null)
  const queryKey = JSON.stringify([mediaType, sourceCardId, usageStatus, page])
  const currentResult = result?.key === queryKey ? result.data : undefined

  const hasResult = !!currentResult
  useLayoutEffect(() => {
    const list = fileList.current
    if (!list || !open) return
    list.scrollTop = fileScroll.current.queryKey === queryKey ? fileScroll.current.top : 0
    return () => { fileScroll.current = { queryKey, top: list.scrollTop } }
  }, [open, queryKey, hasResult, overlay, picking, handoff])

  useLayoutEffect(() => {
    if (!open) return
    if (preview) {
      previewArea.current?.focus({ preventScroll: true })
    } else if (previewTrigger.current) {
      const trigger = previewTrigger.current.isConnected ? previewTrigger.current : listArea.current
      trigger?.focus({ preventScroll: true })
      previewTrigger.current = undefined
    }
  }, [open, preview])

  useEffect(() => {
    if (!open) return
    const request = Canvases.canvasFiles({ canvasId, projectId, mediaType, sourceCardId, usageStatus, page })
    let current = true
    setLoading(true)
    setFailed(false)
    request.then(({ data }) => {
      if (!current) return
      setResult(data ? { key: queryKey, data } : undefined)
      if (data && page > data.pagination.max_page) setPage(data.pagination.max_page)
    }).catch(() => {
      if (current) setFailed(true)
    }).finally(() => {
      if (current) setLoading(false)
    })
    return () => { current = false; request.cancel() }
  }, [open, canvasId, projectId, mediaType, sourceCardId, usageStatus, page, queryKey, attempt, savedRevision, publication, setPage])

  const formattedTime = new Intl.DateTimeFormat(currentLanguage(), { dateStyle: 'medium', timeStyle: 'short' })
  // 仅按受理快照和实际输出归属。转移、删除或事后关联生成卡均不能改写历史。
  const history = new Map<string, { runId: string; shotId?: string; label: string }[]>()
  if (open) for (const run of context.runs) {
    const place = run.production
    const shot = shots.find(item => item.id === place?.shot_card_id && (!place.shot_id || place.shot_id === item.shot_id))
    const purpose = place?.purpose && Object.hasOwnProperty.call(positionLabels, place.purpose)
      ? uiText(positionLabels[place.purpose as keyof typeof positionLabels]) : place?.purpose
    for (const node of run.nodes) for (const output of node.outputs) {
      if (!output.file_id || output.source.card_id !== node.card_id || output.source.canvas_id !== canvasId) continue
      const current = context.outputs?.[node.card_id]?.find(item => item.file_id === output.file_id &&
        item.result_set_id === node.result_set_id && item.source.position === output.source.position)
      const status = node.status !== 'succeeded' || !node.result_set_id ? uiText('未完整结果')
        : current?.basis_current === false ? uiText('输入变化') : current ? uiText('当前输出') : uiText('历史结果')
      const label = [shot ? shotTitle(shot) : place?.shot_card_id, purpose, place?.alternative_id, place?.position_id,
        uiText('结果 {{index}}', { index: output.source.position + 1 }), status,
        run.accepted_at && formattedTime.format(new Date(run.accepted_at))].filter(Boolean).join(' · ')
      const entries = history.get(output.file_id) ?? []
      entries.push({ runId: run.id, shotId: place?.position_id && purpose ? shot?.id : undefined, label })
      history.set(output.file_id, entries)
    }
  }

  // 同一文件可用于多个位置，文件视图和导出仍按文件身份去重。
  const rows = (currentResult?.items ?? []).map(file => {
    const placements = shots.flatMap(shot => {
      const positions = arrangedPositions(shot)
      const title = shotTitle(shot)
      const labels = (history.get(file.file_id) ?? []).filter(item => item.shotId === shot.id).map(item => item.label)
      for (const position of positions) {
        if (position.external_sources?.some(source => source.file_id === file.file_id &&
          file.sources.some(item => item.card_id === source.card_id))) {
          labels.push(uiText('外部成果') + ' · ' + title + ' · ' + positionText(uiText, position))
        }
      }
      return labels.length ? [{ id: shot.id, labels }] : []
    })
    return { file, placements }
  })
  const groups = grouped && shots.length ? [...shots.map(shot => ({
    id: shot.id, title: shotTitle(shot),
    items: rows.filter(row => row.placements.some(item => item.id === shot.id)),
  })), { id: '', title: uiText('未关联'), items: rows.filter(row => !row.placements.length) }]
    : [{ id: '', title: '', items: rows }]

  const scope = new URLSearchParams({ canvas: canvasId })
  if (projectId) {
    scope.set('project', projectId)
    if (chapterId) scope.set('chapter', chapterId)
  }
  if (preview) scope.set('file', preview.file_id)

  const sourceName = (source: CanvasFileSource) => source.deleted
    ? uiText('{{name}} · 来源卡已删除', { name: source.name })
    : source.name
  const close = () => { setHandoff(undefined); previewTrigger.current = undefined; setView(undefined); setPreview(undefined) }
  const { locate, suspended, resume, discard } = useDrawerLocation(onLocate, close)

  const title = uiText(control ? '生成控制' : '画布成果')
  const uniqueSource = preview?.sources.length === 1 ? preview.sources[0] : undefined
  const selected = preview ? uniqueSource?.deleted ? undefined : uniqueSource?.card_id : sourceCardId
  const showControl = () => {
    setHandoff(undefined)
    const owner = selected && canvas.cards?.find(card => 'productions' in card && card.productions?.some(item => item.model_card_id === selected))
    if (owner && !expanded.includes(owner.id)) setExpanded([...expanded, owner.id])
    setView('control')
  }
  useImperativeHandle(controlRef, () => () => { discard(); showControl() })
  return <>
    {suspended && <Button size="small" onClick={resume}>{uiText('返回画布成果')}</Button>}
    <WorkbenchIconButton variant="quiet" label={uiText('生成控制')} icon={<ControlOutlined />} aria-expanded={control}
      onClick={event => { trigger.current = event.currentTarget; discard(); if (control) close(); else showControl() }} />
    <WorkbenchIconButton variant="quiet" label={uiText('画布成果')} icon={<FolderOpenOutlined />} aria-expanded={open && !suspended}
      onClick={event => { trigger.current = event.currentTarget; if (suspended) resume(); else if (open) close(); else setView('files') }} />
    <WorkbenchDetails drawer expandable ariaLabel={title} title={open && preview ? preview.name : title}
      open={!!view && !suspended} onClose={close} trigger={trigger.current}
      headerLeading={<>
        {open && preview && <WorkbenchIconButton variant="quiet" icon={<ArrowLeftOutlined />}
          label={uiText('返回画布文件')} onClick={() => setPreview(undefined)} />}
        <Button size="small" onClick={control ? () => setView('files') : showControl}>{uiText(control ? '画布成果' : '生成控制')}</Button>
      </>}>
      {control && <GenerationControl onHandoff={onChange && (id => { setPreview(undefined); setHandoff(id); setView('files') })} {...context} filter={filter} setFilter={setFilter} checked={checked} setChecked={setChecked} canvas={canvas} onPrerequisite={id => { close(); onLocate(id, true) }} onLocate={id => { close(); onInspect(id) }} expanded={expanded}
        selected={selected} scroll={controlScroll}
        toggle={id => setExpanded(expanded.includes(id) ? expanded.filter(key => key !== id) : [...expanded, id])}
        onResults={id => {
          setPreview(undefined)
          setSourceCardId(id)
          setPage(1)
          if (id !== sourceCardId) exportState.clearSelection()
          setView('files')
        }} />}
      {open && handoff && <ShotHandoff canvas={canvas} runs={context.runs} target={handoff} onChange={onChange} back={showControl} />}
      {open && !handoff && <>
        {preview && <section ref={previewArea} tabIndex={-1} className="generation-drawer-media generation-files-preview" aria-label={uiText('媒体预览')}>
          {preview.media_type === 'image'
            ? <ImageCardPreview key={preview.file_id} fileId={preview.file_id} alt={preview.name} />
            : <PlaybackContent key={preview.file_id} fileId={preview.file_id} type={preview.media_type}
              label={preview.name} poster={resolveAssetUrl(preview.thumbnail)} />}
          <div className="generation-file-detail">
            <ResultExtraction key={preview.file_id} file={preview} canvas={canvas} runs={context.runs} outputs={context.outputs} onChange={onChange} />
            {(history.get(preview.file_id) ?? []).map(({ runId, label }, index) => <div key={index}>
              <small>{label}</small>
              <Button size="small" onClick={() => { close(); onRun(runId) }}>{uiText('查看运行')}</Button>
            </div>)}
            {preview.sources.filter(source => !source.deleted && canvas.cards?.some(card =>
              card.id === source.card_id && card.type?.startsWith('model.'))).map(source =>
              <Button key={source.card_id} size="small" onClick={() => { close(); onInspect(source.card_id) }}>
                {uiText('到生成卡准备验收')} · {source.name}
              </Button>)}
            <strong>{uiText('当前画布')}</strong>
            <CanvasFileUsages usage={preview.used_by} onLocate={locate} />
            <strong>{uiText('可见文件用途')}</strong>
            <FileOwnership fileId={preview.file_id} key={preview.file_id} canvasFilesHref={'/files?' + scope} />
          </div>
        </section>}
        <section ref={listArea} tabIndex={-1} className="generation-files" hidden={!!preview} aria-label={uiText('画布文件列表')}>
          {!!shots.length && <div className="generation-files-filters">
            <Button size="small" aria-pressed={design} onClick={() => setOverlay(design ? undefined : 'design')}>{uiText('设计预览')}</Button>
            <Button size="small" aria-pressed={!overlay && picking} onClick={() => { setOverlay(undefined); setPicking(!!overlay || !picking) }}>{uiText('镜头选片')}</Button>
            <Button size="small" aria-pressed={overlay === 'originals'} onClick={() => setOverlay(overlay === 'originals' ? undefined : 'originals')}>{uiText('原件交接')}</Button>
          </div>}
          {canvas.fixed_source?.shooting_plan_id && (overlay || picking) && <ShotUpdates
            key={(overlay ?? 'picking') + selectionReloadCount} canvas={canvas} projectId={projectId} revision={savedRevision} runs={context.runs}
            blocked={selectionBlocked}
            warning={design ? undefined : overlay === 'originals' ? uiText('切换将清空本次后期备注') : uiText('切换将清空本次未确认手记')}
            refresh={async () => {
              if (await refreshSelections()) setSelectionReloadCount(value => value + 1)
            }} />}
          {overlay === 'originals' && shots.length ? <ShotOriginals key={selectionReloadCount} canvas={canvas} projectId={projectId} />
            : design && shots.length ? <ShotPreview selectionReloadCount={selectionReloadCount}
            thumbnails={new Map(currentResult?.items.map(file => [file.file_id, resolveAssetUrl(file.thumbnail)]))}
            runs={context.runs} canvas={canvas} selectedCards={selectedCards} catalog={context.catalog} outputs={context.outputs} />
            : picking && shots.length ? <ShotSelections key={selectionReloadCount} revision={savedRevision} catalog={context.catalog} outputs={context.outputs} onLocate={locate} canvas={canvas} shots={shots} runs={context.runs} onChange={onChange} /> : <>
          <div className="generation-files-filters">
            <Select aria-label={uiText('媒体类型')} value={mediaType ?? ''} options={[
              { value: '', label: uiText('全部类型') },
              ...Object.entries(mediaLabels).map(([value, label]) => ({ value, label: uiText(label) })),
            ]} onChange={value => { setMediaType((value || undefined) as FileType | undefined); setPage(1); exportState.clearSelection() }} />
            <Select aria-label={uiText('来源卡片')} value={sourceCardId || ''}
              classNames={{ popup: { root: 'generation-file-source-options' } }} options={[
              { value: '', label: uiText('全部来源') },
              ...(sourceCardId && !result?.data.sources.some(source => source.card_id === sourceCardId)
                ? [{ value: sourceCardId, label: canvas.display_titles?.['card:' + sourceCardId] || uiText('生成卡') }] : []),
              ...(result?.data.sources || []).map(source => ({ value: source.card_id, label: sourceName(source) })),
            ]} onChange={value => { setSourceCardId(value || undefined); setPage(1); exportState.clearSelection() }} />
            <Select<UsageStatus | ''> aria-label={uiText('使用状态')} value={usageStatus ?? ''} options={[
              { value: '' as const, label: uiText('全部状态') },
              { value: 'in_use' as const, label: uiText('在用') },
              { value: 'unused' as const, label: uiText('未在用') },
            ]} onChange={value => { setUsageStatus(value || undefined); setPage(1); exportState.clearSelection() }} />
          </div>
          {loading && !currentResult && <Spin aria-label={uiText('正在读取画布文件')} />}
          {failed && <Alert type="error" message={uiText('读取画布文件失败')} action={
              <Button size="small" onClick={() => setAttempt(value => value + 1)}>{uiText('重试')}</Button>
            } />}
          {currentResult && <>
              {!!shots.length && <Button size="small" onClick={() => setGrouped(!grouped)}>{uiText(grouped ? '按文件' : '按分镜')}</Button>}
              <small role="status">{uiText('共 {{count}} 项文件', { count: currentResult.pagination.total })}</small>
              {currentResult.items.length ? <ul ref={fileList} className="generation-files-list"
                onScroll={event => setOffset({ queryKey, top: event.currentTarget.scrollTop })}>
                {groups.filter(group => group.items.length).map(group => <Fragment key={group.id}>
                  {group.title && <li role="presentation"><h4>{group.title}</h4></li>}
                  {group.items.map(({ file, placements }) => {
                    const Icon = mediaIcons[file.media_type]
                    const thumbnail = resolveAssetUrl(file.thumbnail) ?? (file.media_type === 'image' ? buildFileDownloadUrl(file.file_id) : undefined)
                    return <li key={file.file_id} className="generation-drawer-row">
                      <CanvasFileSelection fileId={file.file_id} name={file.name} state={exportState} />
                      <Button className="generation-files-row" variant="quiet" aria-label={uiText('预览 {{name}}', { name: file.name })}
                        onClick={event => { previewTrigger.current = event.currentTarget; setPreview(file) }}>
                        <span className="generation-files-thumbnail">
                          {thumbnail ? <img src={thumbnail} alt="" loading="lazy" /> : <Icon aria-hidden />}
                        </span>
                        <span className="generation-files-metadata">
                          <strong>{file.name}</strong>
                          <small>{uiText(mediaLabels[file.media_type])} · <time dateTime={file.created_at}>{formattedTime.format(new Date(file.created_at))}</time></small>
                          {placements.flatMap(item => !group.id || group.id === item.id ? item.labels : []).map((label, index) => <small key={index}>{label}</small>)}
                          <small>{file.sources.map(sourceName).join(' / ') || uiText('来源卡未知')}</small>
                        </span>
                      </Button>
                      <CanvasFileUsages usage={file.used_by} onLocate={locate} />
                    </li>
                  })}
                </Fragment>)}
              </ul> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={uiText(mediaType || sourceCardId || usageStatus ? '没有符合筛选条件的文件' : '暂无画布文件')} />}
              {currentResult.pagination.max_page > 1 && <div className="generation-files-pagination">
                <Button size="small" disabled={page === 1} onClick={() => setPage(value => value - 1)}>{uiText('上一页')}</Button>
                <small>{currentResult.pagination.page} / {currentResult.pagination.max_page}</small>
                <Button size="small" disabled={page >= currentResult.pagination.max_page} onClick={() => setPage(value => value + 1)}>{uiText('下一页')}</Button>
              </div>}
            </>}
          <CanvasFileExportActions state={exportState} total={loading || failed ? undefined : currentResult?.pagination.total}
            onSelectAll={() => void exportState.selectAll(async () => {
              const { data } = await Canvases.canvasFilesSelect({ canvasId, projectId, mediaType, sourceCardId, usageStatus })
              if (!data) throw new Error('Missing canvas file selection')
              return data.file_ids
            })} />
          </>}
        </section>
      </>}
    </WorkbenchDetails>
  </>
}
