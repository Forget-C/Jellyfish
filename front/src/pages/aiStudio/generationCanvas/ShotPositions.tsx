import { type ReactNode, useState } from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { ConfigProvider, Dropdown, Flex, Input } from 'antd'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument, ShotDesignCard, CanvasProductionPosition } from '../../../services/generated'
import type { GenerationCard } from './graphRules'
import { useUiText } from '../../../uiText'

type Position = CanvasProductionPosition
export const positionLabels: Record<Position['purpose'], string> = {
  start_frame: '起始图', end_frame: '结束图', key_frame: '关键图', image: '独立图片', video: '整镜视频', segment: '视频片段',
  external: '外部制作', live_action: '实拍', audio: '纯声音', black: '黑场', post: '后期说明', note: '仅说明',
}
const fields = [['start', '起始状态'], ['end', '结束状态'], ['handoff', '交接'], ['intent', '对应意图']] as const

export function externalSourceTitle(t: ReturnType<typeof useUiText>, document: CanvasDocument, id: string) {
  const name = document.display_titles?.['card:' + id]
  if (name && !document.cards?.some(card => card.id !== id && document.display_titles?.['card:' + card.id] === name)) return name
  const type = document.cards?.find(card => card.id === id)?.type
  return (name || (type === 'content.image' ? t('图片') : type === 'content.audio' ? t('音频') : t('视频'))) + ' · ' + id.slice(0, 8)
}

function ExternalSources({ document, position, disabled, update }: {
  document: CanvasDocument; position: Position; disabled?: boolean; update: (sources: Position['external_sources']) => void
}) {
  const t = useUiText()
  const sources = position.external_sources ?? []
  const candidates = (document.cards ?? []).flatMap(card => {
    if (!('file_id' in card) || !card.file_id) return []
    if ('uploading' in card && card.uploading) return []
    const supported = card.type === 'content.image'
      ? ['start_frame', 'end_frame', 'key_frame', 'image', 'external', 'live_action']
      : card.type === 'content.video' ? ['video', 'segment', 'external', 'live_action']
        : card.type === 'content.audio' ? ['audio', 'external'] : []
    return supported.includes(position.purpose) ? [{ card_id: card.id, file_id: card.file_id }] : []
  })
  const label = (id: string) => externalSourceTitle(t, document, id)
  const available = candidates.filter(item => !sources.some(source => source.file_id === item.file_id))
  return <>
    {sources.map(source => <Flex wrap align="center" gap="small" key={source.card_id}>
      <span>{t('外部成果')} · {label(source.card_id)}</span>
      {!disabled && <WorkbenchButton variant="quiet" aria-label={t('解除外部成果') + ' ' + label(source.card_id)}
        onClick={() => update(sources.filter(item => item !== source))}>{t('解除')}</WorkbenchButton>}
    </Flex>)}
    {!disabled && !!available.length && <Dropdown trigger={['click']} menu={{
      items: available.map(item => ({ key: item.card_id, label: label(item.card_id),
        onClick: () => update([...sources, item]) })),
    }}>
      <WorkbenchButton variant="quiet">{t('指定外部成果')}</WorkbenchButton>
    </Dropdown>}
  </>
}

/** 整镜设计始终可见。仅切换查看范围时不改动文档或生成卡关系。 */
export function ShotPositions({ document, items = [], productions, disabled, onChange }: {
  document: CanvasDocument; items?: Position[]; productions?: { position_id?: string | null }[]; disabled?: boolean; onChange: (next: Position[]) => void
}) {
  const t = useUiText()
  const [selected, select] = useState('')
  const index = items.findIndex(item => item.position_id === selected)
  const current = items[index]
  const move = (offset: number) => {
    const next = [...items]
    next.splice(index, 1)
    next.splice(index + offset, 0, current)
    onChange(next)
  }
  if (disabled && !items.length) return null
  return <section aria-label={t('制作位置')}>
    <Flex vertical gap="small">
      <Flex wrap align="center" gap="small">
        <ConfigProvider componentDisabled={false}>
          {items.length > 0 && <WorkbenchButton variant="quiet" aria-pressed={!current} onClick={() => select('')}>{t('整镜')}</WorkbenchButton>}
          {items.map((item, i) => <WorkbenchButton key={item.position_id} variant={current === item ? 'secondary' : 'quiet'}
            aria-pressed={current === item} onClick={() => select(item.position_id)}>{t(positionLabels[item.purpose])} {i + 1}</WorkbenchButton>)}
        </ConfigProvider>
        {!disabled && <Dropdown trigger={['click']} menu={{
          items: Object.entries(positionLabels).map(([key, label]) => ({ key, label: t(label) })),
          onClick: ({ key }) => {
            const id = crypto.randomUUID()
            onChange([...items, { position_id: id, purpose: key as Position['purpose'] }])
            select(id)
          },
        }}>
          <WorkbenchButton icon={<PlusOutlined />} variant="quiet">{t('添加制作位置')}</WorkbenchButton>
        </Dropdown>}
      </Flex>
      {current && <>
        <Flex wrap align="center" gap="small">
          <strong>{t(positionLabels[current.purpose])} {index + 1}</strong>
          {!disabled && <>
            <WorkbenchIconButton label={t('上移制作位置')} icon={<ArrowUpOutlined />} disabled={!index} onClick={() => move(-1)} />
            <WorkbenchIconButton label={t('下移制作位置')} icon={<ArrowDownOutlined />} disabled={index === items.length - 1} onClick={() => move(1)} />
            <WorkbenchIconButton label={t('移除制作位置')} icon={<DeleteOutlined />} disabled={!!current.selection || !!current.external_sources?.length || productions?.some(item => item.position_id === current.position_id)} onClick={() => onChange(items.filter(item => item !== current))} />
          </>}
        </Flex>
        <ExternalSources document={document} position={current} disabled={disabled}
          update={external_sources => onChange(items.map(item => item !== current ? item : { ...item, external_sources }))} />
        {fields.map(([key, label]) => <label key={key}>{t(label)}
          <Input aria-label={t(label)} readOnly={disabled}
            value={current[key] || ''} onChange={event => onChange(items.map(item => item !== current ? item : { ...item, [key]: event.target.value }))} />
        </label>)}
      </>}
    </Flex>
  </section>
}

/** 位置编号只在拍法内展示，所有关联仍使用镜头内唯一的位置身份。 */
export function arrangedPositions(shot: ShotDesignCard) {
  return [shot, ...(shot.alternatives ?? [])].flatMap((plan, alternative) =>
    (plan.production_positions ?? []).map((position, index) => ({ ...position, alternative, index })))
}

/** 局部替代在第一个原片段处插入一次，范围外的位置不随替代丢失。 */
export function officialPositions(shot: ShotDesignCard) {
  const positions = arrangedPositions(shot)
  const plans = shot.alternatives ?? []
  const byPlan = (index: number) => positions.filter(item => item.alternative === index)
  const whole = plans.findIndex(plan => plan.is_official && plan.replaces === 'whole')
  if (whole >= 0) return byPlan(whole + 1)
  return byPlan(0).flatMap(item => {
    const index = plans.findIndex(plan => plan.is_official && Array.isArray(plan.replaces)
      && plan.replaces.includes(item.position_id))
    if (index < 0) return [item]
    return plans[index].replaces[0] === item.position_id ? byPlan(index + 1) : []
  })
}

const segments = (items: Position[]) => items.filter(item => item.purpose === 'segment').map(item => item.position_id)
const continuous = (ids: string[], range: string[]) => {
  const start = ids.indexOf(range[0])
  return start >= 0 && range.every((id, offset) => ids[start + offset] === id)
}

/** 查看某种拍法仅切换编辑上下文，始终以当前安排的连续片段界定范围。 */
export type ApplyArrangement = (positions: Position[], additions?: { updateExisting?: boolean; cards: GenerationCard[]; productions: ShotDesignCard['productions'] }) => void

export function ShotArrangements({ document, shot, disabled, onChange, onCreate, planning }: {
  document: CanvasDocument
  onCreate?: (shot: ShotDesignCard, cards: GenerationCard[], updateExisting?: boolean) => void
  planning: (shot: ShotDesignCard, edit: ApplyArrangement, alternative: boolean) => ReactNode
  shot: ShotDesignCard; disabled?: boolean; onChange: (shot: ShotDesignCard) => void
}) {
  const t = useUiText()
  const [active, select] = useState('')
  const [draft, setDraft] = useState<string[]>()
  const [warning, warn] = useState(false)
  const { production_positions: items = [], alternatives = [], productions } = shot
  const current = alternatives.find(item => item.alternative_id === active)
  const ids = segments(items)
  const show = (id: string) => { select(id); warn(false); setDraft(undefined) }
  const scope = (value: string | string[]) => {
    if (typeof value === 'string') return t('整镜')
    return t('片段') + ' ' + (ids.indexOf(value[0]) + 1) + (value.length > 1 ? '–' + (ids.indexOf(value[value.length - 1]) + 1) : '')
  }
  const parts = items.filter(item => item.purpose === 'segment' && draft?.includes(item.position_id))
  const confirm = (merge = false) => {
    if (!draft) return
    const range = ids.filter(key => draft.includes(key))
    const conflict = alternatives.some(({ replaces }) => typeof replaces === 'string'
      ? range.length > 0 : !range.length || (range.some(id => replaces.includes(id)) &&
        (range.length !== replaces.length || !range.every(id => replaces.includes(id)))))
    if (draft.length !== range.length || (range.length && !continuous(ids, range)) || conflict) {
      warn(true)
      return
    }
    const alternative_id = crypto.randomUUID()
    // 新范围只继承边界。原位置的生成配置、卡片及选片仍由原拍法持有。
    const last = parts[parts.length - 1]
    const production_positions: Position[] | undefined = merge ? [{
      position_id: crypto.randomUUID(), purpose: 'segment', start: parts[0].start, end: last.end, handoff: last.handoff,
    }] : undefined
    onChange({ ...shot, alternatives: [...alternatives, { alternative_id, replaces: range.length ? range : 'whole', production_positions }] })
    show(alternative_id)
  }
  const edit: ApplyArrangement = (production_positions, additions) => {
    if (current?.is_official && !production_positions.length) {
      warn(true)
      return
    }
    if (!current && alternatives.some(({ replaces }) => Array.isArray(replaces) && !continuous(segments(production_positions), replaces))) {
      warn(true)
      return
    }
    warn(false)
    const next = current ? { ...shot, alternatives: alternatives.map(plan => plan === current ? { ...plan, production_positions } : plan) }
      : { ...shot, production_positions }
    if (additions) onCreate?.({ ...next, productions: additions.productions }, additions.cards, additions.updateExisting)
    else onChange(next)
  }
  if (disabled && !items.length && !alternatives.length) return null
  return <Flex vertical gap="small">
    <Flex wrap gap="small">
      <ConfigProvider componentDisabled={false}>
        {!!alternatives.length && <WorkbenchButton variant={!current ? 'secondary' : 'quiet'} aria-pressed={!current} onClick={() => show('')}>{t(alternatives.some(plan => plan.is_official) ? '原拍法' : '当前拍法')}</WorkbenchButton>}
        {alternatives.map((plan, index) => <WorkbenchButton key={plan.alternative_id} variant={current === plan ? 'secondary' : 'quiet'}
          aria-pressed={current === plan} onClick={() => show(plan.alternative_id)}>
          {t('备选')} {index + 1} · {scope(plan.replaces)}{plan.is_official && ' · ' + t('正式')}
        </WorkbenchButton>)}
      </ConfigProvider>
      {!disabled && !draft && <WorkbenchButton variant="quiet" onClick={() => { warn(false); setDraft([]) }}>{t('添加备选拍法')}</WorkbenchButton>}
      {!disabled && current && !current.production_positions?.length && !draft && <WorkbenchButton variant="quiet" onClick={() => {
        onChange({ ...shot, alternatives: alternatives.filter(plan => plan !== current) })
        show('')
      }}>{t('移除空拍法')}</WorkbenchButton>}
    </Flex>
    {draft && !disabled && <Flex vertical gap="small">
      <span>{t('默认替代整镜，也可选择当前拍法中的连续视频片段。')}</span>
      <Flex wrap gap="small">
        {ids.map((id, index) => <WorkbenchButton key={id} aria-pressed={draft.includes(id)}
          variant={draft.includes(id) ? 'secondary' : 'quiet'} onClick={() => {
            warn(false)
            setDraft(draft.includes(id) ? draft.filter(key => key !== id) : [...draft, id])
          }}>{t('替代片段')} {index + 1}</WorkbenchButton>)}
      </Flex>
      {parts.length > 1 && continuous(ids, parts.map(item => item.position_id)) &&
        <section aria-label={t('核对重新分段')}>
          <strong>{t('原拍法')} · {scope(parts.map(item => item.position_id))}</strong>
          {parts.map(part => <div key={part.position_id}>
            {part.start || '…'} → {part.end || '…'} · {[
              ...productions?.filter(p => p.position_id === part.position_id).map(p => p.model_card_id) ?? [],
              ...part.external_sources?.map(source => source.card_id) ?? [],
            ].join('、')} · {part.selection ? t('已选用') + ' ' + part.selection.card_id + ' · ' + part.selection.file_id.slice(0, 8) : t('未选片')}
          </div>)}
          <p>{t('备选')} · {parts[0].start || '…'} → {parts[parts.length - 1].end || '…'} · {t('新段不继承原卡、配置和选片。')}</p>
          <WorkbenchButton onClick={() => confirm(true)}>{t('保留原拍法，合为新段')}</WorkbenchButton>
        </section>}
      <Flex gap="small">
        <WorkbenchButton onClick={() => show(active)}>{t('放弃添加')}</WorkbenchButton>
        <WorkbenchButton onClick={() => confirm()}>{t('确认范围')}</WorkbenchButton>
      </Flex>
    </Flex>}
    {warning && <span role="alert">{t(current?.is_official ? '请先切回原拍法，再清空制作位置。' : '替代范围重叠或片段不连续，请先整理拍法。')}</span>}
    {!draft && !disabled && planning(current ? { ...shot, production_positions: current.production_positions,
      estimated_duration: current.replaces === 'whole' ? shot.estimated_duration : undefined } : shot, edit, !!current)}
    {!draft && <ShotPositions document={document} key={current?.alternative_id ?? ''} productions={productions}
      items={current ? current.production_positions : items} disabled={disabled} onChange={edit} />}
  </Flex>
}

export function positionText(t: ReturnType<typeof useUiText>, item: Position & { alternative: number; index: number }) {
  const prefix = item.alternative ? t('备选') + ' ' + item.alternative + ' · ' : ''
  return prefix + t(positionLabels[item.purpose]) + ' ' + (item.index + 1)
}
