import { useEffect, useLayoutEffect, useRef } from 'react'
import { Empty, Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { CanvasCatalog, CanvasDocument, CanvasNodeRead, CanvasResolvedOutput, ImageModelCard, ShotDesignCard, TextModelCard, VideoModelCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import { sourceKey } from './promptRules'
import { productionLabels } from './ShotProductions'
import { arrangedPositions, externalSourceTitle, positionText } from './ShotPositions'
import { useCanvasModelDetails } from './useCanvasModelDetails'
import { canvasNodeStatusLabels } from './useGenerationCanvasRuntime'

type Model = ImageModelCard | TextModelCard | VideoModelCard
export type ProductionContext = {
  canvas: CanvasDocument
  catalog?: CanvasCatalog
  nodes: Record<string, CanvasNodeRead>
  outputs?: Record<string, CanvasResolvedOutput[]>
  onLocate: (id: string, reveal?: boolean) => void
}

/** 只读当前制作关系和最近运行快照。条件预检与提交仍由原卡发起。 */
export function GenerationControl({ canvas, catalog, nodes, outputs, onLocate, onPrerequisite, onResults, expanded, toggle, selected, scroll }: ProductionContext & {
  onPrerequisite: (id: string) => void
  onResults: (id: string) => void
  expanded: string[]
  toggle: (id: string) => void
  selected?: string
  scroll: { current: number }
}) {
  const t = useUiText()
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const area = list.current
    if (!area) return
    area.scrollTop = scroll.current
    area.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
    return () => { scroll.current = area.scrollTop }
  }, [scroll, selected])
  const cards = canvas.cards ?? []
  const models = cards.filter((card): card is Model => !!card.type?.startsWith('model.'))
  const byId = new Map(models.map(card => [card.id, card]))
  const shots = cards.filter((card): card is ShotDesignCard => card.type === 'direction.shot')
  const assigned = new Set(shots.flatMap(shot => shot.productions?.map(item => item.model_card_id) ?? []))
  const unlinked = models.filter(card => !assigned.has(card.id))
  const { details, read } = useCanvasModelDetails()
  useEffect(() => {
    const ids = new Set((canvas.cards ?? []).flatMap(card => 'model_id' in card && card.model_id && card.type?.startsWith('model.') ? [card.model_id] : []))
    for (const id of ids) void read(id, false)
  }, [canvas.cards, read])

  const row = (card: Model) => {
    const references = [...(card.input_bindings ?? []), ...('design_media_uses' in card ? card.design_media_uses ?? [] : [])]
    const node = nodes[card.id]
    const definition = catalog?.cards.find(item => item.type === card.type)
    const seconds = card.config && 'seconds' in card.config && card.config.seconds
    const text = card.prompt?.segments?.some(part => part.kind === 'text' && part.text?.trim())
    const count = outputs?.[card.id]?.length ?? 0
    return <article key={card.id} className="generation-drawer-row" aria-current={card.id === selected}>
      <Flex vertical gap={4}>
        <strong>{canvas.display_titles?.['card:' + card.id] || t(definition?.title || '生成卡')}</strong>
        <span>{card.model_id ? details.get(card.model_id)?.option?.name || card.model_id : t('未选择模型')}
          {seconds ? ' · ' + t('{{count}} 秒', { count: seconds }) : ''} · {t(text ? '已填写正文' : '未填写正文')}</span>
        {references.map(binding => {
          const { card_id, canvas_id } = binding.source
          const source = cards.find(item => canvas_id === canvas.id && item.id === card_id)
          const output = outputs?.[card_id]?.find(item => sourceKey(item.source) === sourceKey(binding.source))
          // 候选连线不参与判断。运行快照未确认时，缺少输出仍属未知。
          const waiting = !source || output?.available === false
            || (source.type?.startsWith('model.') && outputs && !output)
            || (source.type?.startsWith('content.') && 'file_id' in source && !source.file_id)
            || (binding.source.port_id === 'image' && 'image_binding' in source && !source.image_binding)
          const fixed = source && 'image_binding' in source ? source.image_binding?.file_id
            : source?.type === 'content.image' && 'file_id' in source && source.file_id
          const image = output?.modality === 'image' ? output.file_id : fixed
          const port = definition?.inputs.find(input => input.id === binding.input_port)
          return <Flex key={binding.id} wrap align="center" gap="small">
            {image && <img width={44} height={36} loading="lazy" src={buildFileDownloadUrl(image)} alt="" />}
            <span>{port ? t(port.label) : binding.input_port} · {binding.subject_name || canvas.display_titles?.['card:' + card_id] || (source && 'name' in source && source.name) || card_id}</span>
            {waiting && <small>{t('等待素材')}</small>}
            {waiting && source && <Button size="small" onClick={() => onPrerequisite(card_id)}>{t('定位前置')}</Button>}
          </Flex>
        })}
        <small>{t(canvasNodeStatusLabels[node?.status] || '尚未生成')} · {outputs ? count ? t('{{count}} 项成果', { count }) : t('尚无成果') : t('正在读取成果')}</small>
        {node?.error_message && <small>{node.error_message}</small>}
        <Flex wrap gap="small">
          <Button size="small" onClick={() => onLocate(card.id)}>{t('定位原卡')}</Button>
          <Button size="small" variant="quiet" onClick={() => onResults(card.id)}>{t('查看成果')}</Button>
        </Flex>
      </Flex>
    </article>
  }

  return <Flex ref={list} vertical gap="small" className="generation-control">
    <small>{t('在原卡编辑和生成，在任务中心查看技术详情。')}</small>
    {shots.map(shot => {
      const shotId = shot.shot_id || canvas.storyboard?.shots.find(item => item.card_id === shot.id)?.shot_id
      const scene = shotId && canvas.storyboard?.scenes?.find(item => item.shot_ids.includes(shotId))
      const open = expanded.includes(shot.id)
      const productions = shot.productions ?? []
      const positions = arrangedPositions(shot)
      return <section key={shot.id}>
        {scene && <small>{scene.title}</small>}
        <Button variant="quiet" aria-expanded={open} onClick={() => toggle(shot.id)}>
          {canvas.display_titles?.['card:' + shot.id] || shot.name || t('镜头卡')}
        </Button>
        {open && <Flex vertical gap="small">
          {positions.map(position => {
            const linked = productions.filter(item => item.position_id === position.position_id)
            return <div key={position.position_id}>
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
              {!linked.length && !position.external_sources?.length && <small>{t('尚未建卡')}</small>}
            </div>
          })}
          {productions.filter(item => !item.position_id).map(item => {
            const card = byId.get(item.model_card_id)
            return card && <div key={card.id}><strong>{t(productionLabels[item.role])}</strong>{row(card)}</div>
          })}
          {!positions.length && !productions.length && <small>{t('尚未建卡')}</small>}
        </Flex>}
      </section>
    })}
    {!!shots.length && !!unlinked.length && <strong>{t('未关联')}</strong>}
    {unlinked.map(row)}
    {!shots.length && !models.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('尚未建卡')} />}
  </Flex>
}
