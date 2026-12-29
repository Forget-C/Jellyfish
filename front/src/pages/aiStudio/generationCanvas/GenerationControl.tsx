import { shotScenes } from './shotPresentation'
import type { LocateFromDrawer } from './useDrawerLocation'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Checkbox, Empty, Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { CancellationStatus } from './CancellationStatus'
import type { CanvasPrecheck, CanvasCatalog, CanvasDocument, CanvasNodeRead, CanvasResolvedOutput, CanvasSnapshot, ImageModelCard, ShotDesignCard, TextModelCard, VideoModelCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import { sourceKey } from './promptRules'
import { RunPreview } from './RunPreview'
import { productionLabels } from './ShotProductions'
import { arrangedPositions, officialPositions, externalSourceTitle, positionText } from './ShotPositions'
import { useCanvasModelDetails } from './useCanvasModelDetails'
import { type SelectionResult, activeNode, canvasNodeLabel, resultOnlyInHistory } from './useGenerationCanvasRuntime'

export const controlFilters = ['全部', '图片', '视频', '未生成', '可以生成', '等待素材', '需要处理', '上次失败', '输入变化', '有成果未选片']

type Model = ImageModelCard | TextModelCard | VideoModelCard
export type ProductionContext = {
  cancelNode?: (runId: string, nodeId: string) => Promise<void>
  cancelling: Set<string>
  selection?: SelectionResult[]
  submitSelection: (items?: CanvasPrecheck[], skipped?: SelectionResult[]) => Promise<void>
  checkCards?: (ids: string[]) => Promise<CanvasPrecheck[] | undefined>
  checking: boolean
  canvas: CanvasDocument
  catalog?: CanvasCatalog
  runs: CanvasSnapshot['runs']
  nodes: Record<string, CanvasNodeRead>
  outputs?: Record<string, CanvasResolvedOutput[]>
  onLocate: LocateFromDrawer
}

/** 按选中范围核对当前制作关系和已保存的实际输入。 */
export function GenerationControl({ cancelNode, cancelling, selection, submitSelection, checkCards, checking, canvas, catalog, nodes, runs, outputs, onLocate, onPrerequisite, onResults, onHandoff, expanded, toggle, selected, scroll, checked, setChecked, filter, setFilter }: ProductionContext & {
  checked: string[]
  setChecked: (ids: string[]) => void
  filter: string
  setFilter: (filter: string) => void
  onPrerequisite: (id: string) => void
  onHandoff?: (id: string) => void
  onResults: (id: string) => void
  expanded: string[]
  toggle: (id: string) => void
  selected?: string
  scroll: { current: number }
}) {
  const t = useUiText()
  const [review, setReview] = useState<CanvasPrecheck[]>()
  const [held, setHeld] = useState<string[]>([])
  const [excluded, setExcluded] = useState<string[]>([])
  const [step, setStep] = useState<number>()
  const stepTitle = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => { stepTitle.current?.focus() }, [step])
  // 取消绑定实际节点，不能将勾选转移到同卡后续的另一轮运行。
  const [targets, setTargets] = useState<string[]>([])
  const cancellable = Object.values(nodes).filter(node => node.task_id && activeNode(node) && node.stage !== 'cancelling')
  const picked = cancellable.filter(node => targets.includes(node.id))
  useEffect(() => {
    setTargets(previous => {
      const active = new Set(Object.values(nodes).filter(node => activeNode(node) && node.stage !== 'cancelling').map(node => node.id))
      const remaining = previous.filter(id => active.has(id))
      return remaining.length === previous.length ? previous : remaining
    })
  }, [nodes])
  // 核对期间曾占用或未核实的卡不能在刷新后自动变为收费重做，须重新核对。
  useLayoutEffect(() => {
    if (!review) return
    const pending = review.filter(({ card_id }) => !outputs || activeNode(nodes[card_id]))
    if (pending.some(({ card_id }) => !held.includes(card_id))) {
      setHeld([...new Set([...held, ...pending.map(item => item.card_id)])])
    }
  }, [review, outputs, nodes, held])
  const canCheck = !!checkCards
  useEffect(() => setReview(undefined), [canvas, checked, canCheck])
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const area = list.current
    if (!area) return
    area.scrollTop = scroll.current
    area.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
    return () => { scroll.current = area.scrollTop }
  }, [scroll, selected, review])
  const cards = canvas.cards ?? []
  const models = cards.filter((card): card is Model => !!card.type?.startsWith('model.'))
  const byId = new Map(models.map(card => [card.id, card]))
  const shots = cards.filter((card): card is ShotDesignCard => card.type === 'direction.shot')
  const assigned = new Set(shots.flatMap(shot => shot.productions?.map(item => item.model_card_id) ?? []))
  // 同一位置没有显式主卡时不能按数组顺序推断。外部成果与备选仅允许单独加入。
  // 更晚的失败或取消不能抹掉先前的成功记录。
  const completed = new Set(runs.flatMap(run => run.nodes.filter(node =>
    node.status === 'succeeded' || node.result_set_id || node.outputs.length).map(node => node.card_id)))
  const selectedPositions = new Set<string>()
  const joins = new Set<string>()
  const exceptions = new Map<string, string>()
  for (const shot of shots) {
    const positions = arrangedPositions(shot)
    const official = new Set(officialPositions(shot).map(item => item.position_id))
    for (const link of shot.productions ?? []) {
      const position = positions.find(item => item.position_id === link.position_id)
      const previous = position && positions.find(p => p.alternative === position.alternative && p.index === position.index - 1)
      const bridge = position && canvas.fixed_source?.shot_basis?.[shot.id]?.incoming_bridges?.[position.position_id]
      if (position?.purpose === 'segment' && previous?.purpose === 'segment' &&
        (bridge?.kind === 'manual' || (previous.handoff?.trim() && previous.handoff.trim() === position.start?.trim()))) {
        joins.add(link.model_card_id)
      }
      if (position?.selection) selectedPositions.add(link.model_card_id)
      const reason = !position ? '制作目标待核实'
        : position.external_sources?.length ? '外部成果仍保留，另行尝试'
          : !official.has(position.position_id) ? '备选尝试，不切换拍法'
            : (shot.productions ?? []).filter(item => item.position_id === link.position_id).length > 1
              ? '多张尝试卡，请单独指定' : undefined
      if (reason) exceptions.set(link.model_card_id, reason)
    }
  }
  const unlinked = models.filter(card => !assigned.has(card.id))
  const { details, read } = useCanvasModelDetails()
  useEffect(() => {
    const ids = new Set((canvas.cards ?? []).flatMap(card => 'model_id' in card && card.model_id && card.type?.startsWith('model.') ? [card.model_id] : []))
    for (const id of ids) void read(id, false)
  }, [canvas.cards, read])

  // 仅按已采用的引用和最近快照估计可运行性，正式检查仍以执行预检为准。
  const states = new Map(models.map(card => {
    const bindings = [...(card.input_bindings ?? []), ...('design_media_uses' in card ? card.design_media_uses ?? [] : [])]
    const references = bindings.map(binding => {
      const { card_id, canvas_id } = binding.source
      const source = cards.find(item => canvas_id === canvas.id && item.id === card_id)
      const output = outputs?.[card_id]?.find(item => sourceKey(item.source) === sourceKey(binding.source))
      // 候选连线不参与判断。运行快照未确认时，缺少输出仍属未知。
      const waiting = !source || output?.available === false
        || (source.type?.startsWith('model.') && outputs && !output)
        || (source.type?.startsWith('content.') && 'file_id' in source && !source.file_id)
        || (binding.source.port_id === 'image' && 'image_binding' in source && !source.image_binding)
      return { binding, source, output, waiting }
    })
    const node = nodes[card.id]
    const current = outputs?.[card.id] ?? []
    const text = card.prompt?.segments?.some(part => part.kind === 'text' && part.text?.trim())
    const waiting = references.some(ref => ref.waiting)
    const capability = card.model_id && details.get(card.model_id)?.option?.capability
    const incomplete = !text || !capability || card.type !== 'model.' + capability.modality
    const media = card.type === 'model.image' || card.type === 'model.video'
    const ready = !!outputs && media && !incomplete && !waiting && !activeNode(node) && node?.status !== 'blocked'
    const produced = current.length > 0 || completed.has(card.id)
    const pending = !outputs || activeNode(node)
    const reason = exceptions.get(card.id) ?? (shots.length && !assigned.has(card.id) ? '制作目标待核实' : undefined)
    const automatic = ready && !produced && !reason
    const matches: Record<string, boolean> = {
      全部: true, 图片: card.type === 'model.image', 视频: card.type === 'model.video',
      未生成: !pending && !produced,
      可以生成: ready, 等待素材: waiting, 需要处理: !!incomplete || node?.status === 'blocked',
      上次失败: node?.status === 'failed',
      输入变化: current.some(item => item.basis_current === false) || resultOnlyInHistory(node, current),
      有成果未选片: media && !selectedPositions.has(card.id) && [...current, ...(node?.outputs ?? [])].some(item => !!item.file_id && item.available !== false),
    }
    return [card.id, { references, text, ready, media, automatic, reason, produced, pending, visible: matches[filter] }]
  }))
  // 只沿已采用的末帧引用反查受影响卡片，候选连线和固定选帧不跟随。
  const followers = new Map<string, Set<string>>()
  for (const [target, state] of states) {
    for (const { source } of state.references) {
      if (source?.type !== 'processor.last_frame') continue
      const upstream = canvas.edges?.find(edge => edge.target_card === source.id && edge.target_port === 'video')?.source_card
      if (!upstream) continue
      const targets = followers.get(upstream) ?? new Set<string>()
      targets.add(target)
      followers.set(upstream, targets)
    }
  }
  const visible = (id: string) => states.get(id)?.visible
  const visibleIds = models.filter(card => visible(card.id)).map(card => card.id)
  const selectedIds = new Set(checked)
  const change = (ids: string[], add: boolean) => {
    const next = new Set(selectedIds)
    for (const id of ids) {
      if (add) next.add(id)
      else next.delete(id)
    }
    setChecked([...next])
  }
  const checkbox = (label: string, ids: string[], caption?: string, individual = false) => {
    const targets = [...new Set(ids.filter(id => visible(id) && (individual ? states.get(id)?.media : states.get(id)?.automatic)))]
    if (!targets.length) return null
    const count = targets.filter(id => selectedIds.has(id)).length
    const mixed = count > 0 && count < targets.length
    return <Checkbox aria-label={label} aria-checked={mixed ? 'mixed' : count > 0}
      disabled={checking} checked={count === targets.length} indeterminate={mixed}
      onChange={event => change(targets, event.target.checked)}>{caption}</Checkbox>
  }

  const scenes = new Map(shots.map(shot => [shot.id, shotScenes(canvas, shot, t)] as const))
  const shownScenes = new Set<string>()
  const row = (card: Model) => {
    const state = states.get(card.id)
    if (!state?.visible) return null
    const { references, text } = state
    const node = nodes[card.id]
    const definition = catalog?.cards.find(item => item.type === card.type)
    const title = canvas.display_titles?.['card:' + card.id] || t(definition?.title || '生成卡')
    const seconds = card.config && 'seconds' in card.config && card.config.seconds
    const count = outputs?.[card.id]?.length ?? 0
    return <article key={card.id} className="generation-drawer-row" aria-current={card.id === selected}>
      <Flex vertical gap={4}>
        <Flex gap="small">{checkbox(t('选择{{name}}', { name: title }), [card.id], undefined, true)}<strong>{title}</strong></Flex>
        <span>{card.model_id ? details.get(card.model_id)?.option?.name || card.model_id : t('未选择模型')}
          {seconds ? ' · ' + t('{{count}} 秒', { count: seconds }) : ''} · {t(text ? '已填写正文' : '未填写正文')}</span>
        {references.map(({ binding, source, output, waiting }) => {
          const { card_id } = binding.source
          const fixed = source && 'image_binding' in source ? source.image_binding?.file_id
            : source?.type === 'content.image' && 'file_id' in source && source.file_id
          const image = output?.modality === 'image' ? output.file_id : fixed
          const port = definition?.inputs.find(input => input.id === binding.input_port)
          return <Flex key={binding.id} wrap align="center" gap="small">
            {image && <img width={44} height={36} loading="lazy" src={buildFileDownloadUrl(image)} alt="" />}
            <span>{port ? t(port.label) : binding.input_port} · {binding.subject_name || canvas.display_titles?.['card:' + card_id] || (source && 'name' in source && source.name) || card_id}</span>
            {source && 'frame_origin' in source && source.frame_origin && <small>
              {t('固定来源')} · {source.frame_origin.source_file_id} · {(source.frame_origin.at_ms / 1000).toFixed(3)} {t('秒')}
            </small>}
            {source?.type === 'processor.last_frame' && <small>{t('动态末帧')}{image && !waiting ? ' · ' + image : ''}</small>}
            {waiting && <small>{t('等待素材')}</small>}
            {waiting && states.get(card_id)?.ready && <Button size="small" disabled={checking || selectedIds.has(card_id)}
              onClick={() => change([card_id], true)}>{t(selectedIds.has(card_id) ? '已加入前置卡' : '加入前置卡')}</Button>}
            {waiting && source && <Button size="small" onClick={() => onPrerequisite(card_id)}>{t('定位前置')}</Button>}
          </Flex>
        })}
        {Array.from(followers.get(card.id) ?? []).map(target => <Button size="small" key={target} style={{ height: 'auto', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
          onClick={() => onLocate(target)}>{t('定位动态末帧使用卡片 {{name}}', { name: canvas.display_titles?.['card:' + target] || target })}</Button>)}
        <small>{t(canvasNodeLabel(node) || '尚未生成')} · {outputs ? count ? t('{{count}} 项成果', { count }) : t('尚无成果') : t('正在读取成果')}</small>
        {node?.task_id && (node.status === 'cancelled' || node.stage === 'cancelling') &&
          <CancellationStatus key={node.id} node={node} />}
        {state.media && <>
          {state.reason && <small>{t(state.reason)}</small>}
          {state.produced && <small>{t('已产出，勾选将重做，可能再次计费')}</small>}
          {state.pending && <small>{t('待核实')}</small>}
          {onHandoff && card.type === 'model.video' && joins.has(card.id) &&
            !references.some(ref => ref.binding.input_port === 'first_frame') && <>
            <small>{t('等待前段素材，尚未采用首帧')}</small>
            <Button size="small" onClick={() => onHandoff(card.id)}>{t('从前段成果选帧')}</Button>
          </>}
          {references.some(ref => ref.waiting) && <small>{t('待承接')}</small>}
        </>}
        {node?.error_message && <small>{node.error_message}</small>}
        <Flex wrap gap="small">
          <Button size="small" onClick={() => onLocate(card.id)}>{t('定位原卡')}</Button>
          <Button size="small" variant="quiet" onClick={() => onResults(card.id)}>{t('查看成果')}</Button>
        </Flex>
      </Flex>
    </article>
  }

  const unresolved = selection?.some(item => item.status === 'unknown')
  const missingCard = (shotId: string) => <Flex wrap align="center" gap="small">
    <small>{t('尚未建卡')}</small>
    <Button size="small" onClick={() => onLocate(shotId)}>{t('定位镜头')}</Button>
  </Flex>
  const statusLabels = { skipped: '未提交', accepted: '已受理', busy: '占用中', stale: '输入过期', blocked: '受阻', unknown: '待核实' }
  if (review && checkCards && review.length === checked.length &&
      review.every(({ card_id }, index) => card_id === checked[index] && byId.has(card_id))) {
    const entries = review.map(preview => {
      const card = byId.get(preview.card_id)!
      const shot = shots.find(item => item.productions?.some(link => link.model_card_id === card.id))
      const link = shot?.productions?.find(item => item.model_card_id === card.id)
      const position = shot && arrangedPositions(shot).find(item => item.position_id === link?.position_id)
      const state = states.get(card.id)
      const allowed = preview.can_run && !!preview.preview_token && !state?.pending && !held.includes(card.id) && !preview.duplicate_charge_task_id
      const risk = state?.produced || state?.reason || !allowed || preview.diagnostics?.length || preview.input.prompt_basis_status?.some(item => item.changed)
      return { preview, card, shot, position, state, allowed, risk }
    })
    const summary = (items: typeof entries) => {
      const videos = items.filter(item => item.card.type === 'model.video')
      const durations = videos.map(({ preview, card }) => preview.model?.params?.seconds ?? (card as VideoModelCard).config?.seconds)
      const seconds = durations.every(value => typeof value === 'number') ? durations.reduce((a, b) => a + b, 0) : t('未知')
      const images = items.filter(item => item.card.type === 'model.image').reduce((total, { preview, card }) =>
        total + (preview.model?.params?.count ?? (card as ImageModelCard).config?.count ?? 1), 0)
      return t('{{shots}} 镜头 · {{positions}} 位置 · {{cards}} 张卡 · {{models}} 个模型 · {{cards}} 次 · {{images}} 张图片 · {{videos}} 个视频 · {{seconds}} 秒 · 重做 {{redo}} · 风险卡 {{risks}}', {
        shots: new Set(items.map(item => item.shot?.id).filter(Boolean)).size,
        positions: new Set(items.flatMap(item => item.position ? [JSON.stringify([item.shot?.id, item.position.position_id])] : [])).size,
        models: new Set(items.map(item => item.card.model_id).filter(Boolean)).size,
        cards: items.length, images, videos: videos.length, seconds,
        redo: items.filter(item => item.state?.produced).length, risks: items.filter(item => item.risk).length,
      })
    }
    const included = entries.filter(item => item.allowed && !excluded.includes(item.card.id))
    const successful = runs.flatMap(run => run.nodes).filter(node =>
      node.status === 'succeeded' && checked.includes(node.card_id))
    const current = step === undefined ? entries : entries.slice(step, step + 1)
    return <Flex key="review" vertical gap="small" className="generation-control">
      <strong>{t('全部安排')} · {summary(entries)}</strong>
      <strong>{t('可提交')} · {summary(included)}</strong>
      <span>{t('本次制作 {{count}} 次 · 估算', { count: included.length })}<span>{t('费用未知')}</span></span>
      <small>{t('本次不含其他操作 · 助手推理 0 次 · 验收 0 次')}</small>
      <small>{t('所选卡历史记录 · 已成功制作 {{count}} 次 · 已用费用未知', { count: successful.length })}</small>
      <Flex wrap align="center" gap="small">
        {step === undefined ? <Button onClick={() => setStep(0)}>{t('逐项核对')}</Button> : <>
          <Button onClick={() => setStep(undefined)}>{t('返回总览')}</Button>
          <Button disabled={!step} onClick={() => setStep(step - 1)}>{t('上一张卡')}</Button>
          <span ref={stepTitle} tabIndex={-1}>{t('第 {{step}} / {{total}} 张', { step: step + 1, total: entries.length })}</span>
          <Button disabled={step + 1 >= entries.length} onClick={() => setStep(step + 1)}>{t('下一张卡')}</Button>
        </>}
      </Flex>
      <Button disabled={checking || unresolved || !included.length} onClick={() => {
        setReview(undefined)
        void submitSelection(included.map(item => item.preview),
          entries.filter(item => !item.allowed || excluded.includes(item.card.id)).map(({ preview }) => ({
            card_id: preview.card_id, status: 'skipped',
            message: excluded.includes(preview.card_id) ? t('未提交') : preview.duplicate_charge_task_id ? t('原请求可能已收费，请在原卡单独核对')
              : preview.diagnostics?.find(issue => issue.blocks.includes('run'))?.message ?? t('未就绪'),
          })))
      }}>{t('确认生成就绪项')}</Button>
      <Button onClick={() => setReview(undefined)}>{t('取消核对')}</Button>
      {current.map(({ preview, card, shot, position, state, allowed }) => <section key={card.id}>
        <Checkbox checked={allowed && !excluded.includes(card.id)} disabled={checking || !allowed}
          onChange={event => setExcluded(event.target.checked ? excluded.filter(id => id !== card.id) : [...excluded, card.id])}>
          {t('本次提交 {{name}}', { name: canvas.display_titles?.['card:' + card.id] || card.id })}
        </Checkbox>
        {state?.produced && <p>{t('已产出，勾选将重做，可能再次计费')}</p>}
        {preview.duplicate_charge_task_id && <p role="alert">
          {t('原请求可能已收费，请在原卡单独核对')} · {preview.duplicate_charge_task_id}
        </p>}
        <details key={step ?? 'all'} open={step !== undefined}>
          <summary>{canvas.display_titles?.['card:' + card.id] || card.id} · {t(!allowed ? '未就绪' : excluded.includes(card.id) ? '未提交' : '可提交')}</summary>
          {shot && <p>{canvas.display_titles?.['card:' + shot.id] || shot.name} · {position && positionText(t, position)}</p>}
          {position && <p>{[position.start, position.end, position.handoff, position.intent].filter(Boolean).join(' · ')}</p>}
          {state?.pending && <p>{t('待核实')}</p>}
          {state?.reason && <p>{t(state.reason)}</p>}
          <RunPreview preview={preview} canvas={canvas} catalog={catalog} includeImpacts
            onLocate={target => onLocate(String(target.card_id || card.id))} />
          {preview.input.prompt_basis_status?.map(item => <p key={item.card_id}>
            {t('创作依据')} · {canvas.display_titles?.['card:' + item.card_id] || item.card_id}
          </p>)}
          {preview.input.used?.map(output => <p key={sourceKey(output.source)}>
            {canvas.display_titles?.['card:' + output.source.card_id] || output.source.card_id} · {output.source.port_id} · {t('结果位置 {{position}}', { position: output.source.position + 1 })} · {output.file_id}
          </p>)}
          <Button size="small" onClick={() => onLocate(card.id)}>{t('定位原卡')}</Button>
        </details>
      </section>)}
    </Flex>
  }

  return <Flex ref={list} vertical gap="small" className="generation-control">
    {cancelNode && cancellable.length > 0 && <Flex vertical gap={4}>
      <strong>{t('正在执行的任务')}</strong>
      {cancellable.map(node => <Checkbox key={node.id} aria-label={t('取消任务 {{id}}', { id: node.task_id })}
        checked={targets.includes(node.id)} disabled={cancelling.has(node.id)}
        onChange={event => setTargets(event.target.checked ? [...targets, node.id] : targets.filter(id => id !== node.id))}>
        {canvas.display_titles?.['card:' + node.card_id] || node.card_id} · {t(canvasNodeLabel(node) || node.status)} · {node.task_id}
      </Checkbox>)}
      <small>{t('已发出的请求可能产生费用。')}</small>
      {picked.some(node => node.stage === 'submission_unknown') && <small>{t('停止跟踪无法保证远端取消。')}</small>}
      <Button disabled={!picked.length || picked.some(node => cancelling.has(node.id))} onClick={() => {
        for (const node of picked) void cancelNode(node.run_id, node.id)
      }}>{t('取消所选任务（{{count}}）', { count: picked.length })}</Button>
    </Flex>}
    {selection?.map(item => <div key={item.card_id}>
      {canvas.display_titles?.['card:' + item.card_id] || item.card_id} · <strong>{t(statusLabels[item.status])}</strong>
      {item.status === 'accepted' && item.receipt && <Flex vertical gap={2} style={{ overflowWrap: 'anywhere' }}>
        <small>{t('运行 {{id}} · 实际费用未知', { id: item.receipt.run_id })}</small>
        {item.receipt.task_ids.map(id => <small key={id}>{t('任务 {{id}}', { id })}</small>)}
      </Flex>}
      {item.message && <p>{item.message}</p>}
    </div>)}
    {unresolved && <Button disabled={checking} onClick={() => void submitSelection()}>{t('核实运行请求')}</Button>}
    <small>{t('在原卡编辑和生成，在任务中心查看技术详情。')}</small>
    <small>{t('批量勾选仅含明确就绪的当前目标。勾选不代表授权或正式选用。')}</small>
    <Flex gap="small" wrap align="center">
      <Button disabled={!checkCards || !checked.length || checking || unresolved} onClick={async () => {
        setStep(undefined)
        setHeld(checked.filter(id => states.get(id)?.pending))
        setExcluded([])
        setReview(await checkCards?.(checked))
      }}>{t('核对本次生成')}</Button>
      <select aria-label={t('筛选生成卡')} value={filter} onChange={event => setFilter(event.target.value)}>
        {controlFilters.map(name =>
          <option key={name} value={name}>{t(name)}</option>)}
      </select>
      {checkbox(t('选择未生成项'), visibleIds, t('选择未生成项'))}
      <small>{t('已选 {{count}} 张，筛选外 {{hidden}} 张', { count: checked.length, hidden: checked.filter(id => !visible(id)).length })}</small>
    </Flex>
    {filter !== '全部' && !visibleIds.length && <Empty description={t('没有符合筛选条件的生成卡')} />}
    {shots.map(shot => {
      const related = scenes.get(shot.id) ?? []
      const open = expanded.includes(shot.id)
      const productions = shot.productions ?? []
      const ids = productions.map(item => item.model_card_id)
      if (filter !== '全部' && !ids.some(visible)) return null
      const title = canvas.display_titles?.['card:' + shot.id] || shot.name || t('镜头卡')
      const positions = arrangedPositions(shot)
      return <section key={shot.id}>
        {related.map(scene => {
          const firstInScene = !shownScenes.has(scene.scene_id)
          shownScenes.add(scene.scene_id)
          return <Flex key={scene.scene_id} gap="small" wrap>
            <small>{scene.title}</small>
            {firstInScene && checkbox(t('选择{{name}}', { name: scene.title }),
              shots.filter(item => scenes.get(item.id)?.some(row => row.scene_id === scene.scene_id))
                .flatMap(item => item.productions?.map(link => link.model_card_id) ?? []),
              t('选择本场'))}
          </Flex>
        })}
        {checkbox(t('选择{{name}}', { name: title }), ids, t('选择本镜'))}
        <Button variant="quiet" aria-expanded={open} onClick={() => toggle(shot.id)}>
          {title}
        </Button>
        {open && <Flex vertical gap="small">
          {positions.map(position => {
            const linked = productions.filter(item => item.position_id === position.position_id)
            const linkedIds = linked.map(item => item.model_card_id)
            if (filter !== '全部' && !linkedIds.some(visible)) return null
            return <div key={position.position_id}>
              {checkbox(t('选择{{name}}', { name: positionText(t, position) }), linkedIds)}
              <strong>{positionText(t, position)}</strong>
              {position.intent && <span> · {position.intent}</span>}
              {position.external_sources?.map(source => <Flex key={source.card_id} wrap gap="small" align="center">
                <span>{t('外部成果')} · {externalSourceTitle(t, canvas, source.card_id)}</span>
                <Button size="small" onClick={() => onLocate(source.card_id)}>{t('定位原卡')}</Button>
              </Flex>)}
              {linked.map(item => {
                const card = byId.get(item.model_card_id)
                return card && row(card)
              })}
              {!linked.length && !position.external_sources?.length && missingCard(shot.id)}
            </div>
          })}
          {productions.filter(item => !item.position_id && visible(item.model_card_id)).map(item => {
            const card = byId.get(item.model_card_id)
            return card && <div key={card.id}><strong>{t(productionLabels[item.role])}</strong>{row(card)}</div>
          })}
          {!positions.length && !productions.length && missingCard(shot.id)}
        </Flex>}
      </section>
    })}
    {!!shots.length && unlinked.some(card => visible(card.id)) && <Flex gap="small">
      {checkbox(t('选择未关联媒体卡'), unlinked.map(card => card.id))}<strong>{t('未关联')}</strong>
    </Flex>}
    {unlinked.map(row)}
    {!shots.length && !models.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('尚未建卡')} />}
  </Flex>
}
