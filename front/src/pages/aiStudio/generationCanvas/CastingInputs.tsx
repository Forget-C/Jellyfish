import { useState, type ReactNode } from 'react'
import { Select } from 'antd'
import { ApiError, StudioCharacterLooksService, type CharacterLookRead, type DeliveredCasting } from '../../../services/generated'
import { angleLabels } from '../assets/components/ResourceReferencePage'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument, CanvasResolvedOutput, ImageModelCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { bindingReferences } from './inputBindings'
import { sourceKey } from './promptRules'

type Props = {
  document: CanvasDocument
  card: ImageModelCard
  candidates: CanvasResolvedOutput[]
  onChange: (card: ImageModelCard) => void
  disabled?: boolean
}

/** 按交付位置重新选择已连线的候选。只有用户确认替换时才解除原图，不随方案同步改写。 */
export function CastingInputs({ document, card, candidates, disabled, onChange }: Props) {
  const t = useUiText()
  const owners = document.cards?.filter(c => c.type === 'direction.shot' && 'productions' in c &&
    c.productions?.some(p => p.model_card_id === card.id))
  const basis = owners?.length === 1 && document.fixed_source?.shot_basis?.[owners[0].id]
  if (!basis || !basis.appearances?.length || !basis.shot.staging?.players?.length) return null
  const images = card.input_bindings?.filter(b => b.input_port === 'image') ?? []
  const current = images[0]
  const old = current && candidates.find(c => sourceKey(c.source) === sourceKey(current.source))
  // 多图与正文引用不能猜测对应关系，必须先在原管理区逐一处理。
  if (images.length > 1 || (current && (!old || bindingReferences(card, current.id).length))) return null
  const replace = (file: string | null, label: string) => {
    const matches = candidates.filter(c => c.modality === 'image' && c.file_id === file)
    const selected = file && matches.length === 1 && matches[0].available !== false ? matches[0] : null
    if (file && !selected) return <small>{t('请先连接唯一可用的原图')} · {file}</small>
    return <WorkbenchButton size="small" disabled={disabled || (!selected && !current) ||
      (!!selected && !!current && sourceKey(selected.source) === sourceKey(current.source))}
      onClick={() => {
        const bindings = card.input_bindings?.filter(b => b !== current) ?? []
        if (selected) bindings.push({ id: crypto.randomUUID(), input_port: 'image', prompt_owned: false, source: selected.source })
        onChange({ ...card, input_bindings: bindings })
      }}>{label}</WorkbenchButton>
  }
  return <details style={{ overflowWrap: 'anywhere' }}>
    <summary>{t('按出镜位置选图')}</summary>
    {old && <p>{t('将替换当前参考图')} · {old.file_id}</p>}
    {basis.appearances.map(row => {
      const player = basis.shot.staging?.players?.find(p => p.participant_id === row.participant_id)
      if (!player) return null
      return [undefined, ...(player.spans ?? [])].map(span => {
        const ref = span?.reference ?? (span?.performer ? 'review' : player.reference)
        const omitted = ref === 'none' || (!ref && row.casting?.omitted)
        const label = [row.name, row.position, row.item_id, player.participant_id,
          span && [span.start_seconds + '–' + span.end_seconds + t('秒'), span.action].join(' ')].filter(Boolean).join(' · ')
        const file = typeof ref === 'object' && ref ? ref.file_id : row.reference_file_id
        return <div key={JSON.stringify([row.object_id, row.item_id, player.participant_id, span?.id])} role="group" aria-label={label}>
          <div>{label}</div>
          {omitted ? replace(null, t('明确不用图片'))
            : ref === 'review' || (ref && ref.object_id !== row.object_id) ? t('图片待核对')
            : file ? <>{file} {replace(file, span?.reference ? t('采用片段指定') : ref ? t('采用本镜指定') : t('采用本场选图'))}</>
            : row.casting ? <LookDefaults key={JSON.stringify([row.casting.character_id, row.casting.actor_id, row.look_id])}
              casting={row.casting} disabled={disabled} replace={replace} /> : t('尚未选图')}
        </div>
      })
    })}
  </details>
}

// 仅在没有更具体决定时按需读取实际制作角色。形象有多解时必须先选套别。
function LookDefaults({ casting, replace, disabled }: {
  casting: DeliveredCasting
  replace: (file: string, label: string) => ReactNode
  disabled?: boolean
}) {
  const t = useUiText()
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [chosen, choose] = useState<string>()
  const [failure, setFailure] = useState<string>()
  const [pending, setPending] = useState(false)
  const check = async () => {
    setPending(true)
    choose(undefined)
    setFailure(undefined)
    setLooks(undefined)
    try {
      const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId: casting.character_id })
      if (!data) throw new Error()
      setLooks(data.filter(l => l.character_id === casting.character_id && l.images.length))
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined
      setFailure(status === 403 || status === 401 ? t('无权读取定妆照')
        : status === 404 ? t('定妆照已失效，请重新核对') : t('暂时无法读取定妆照，请重试'))
    } finally { setPending(false) }
  }
  const look = looks?.length === 1 ? looks[0] : looks?.find(l => l.id === chosen)
  const matches = look?.images.filter(image => (image.actual_actor?.id ?? null) === casting.actor_id) ?? []
  const defaults = matches.filter(image => image.is_primary || (image.is_view_default && image.view_angle !== 'UNKNOWN'))
  return <>
    <WorkbenchButton size="small" disabled={disabled || pending} onClick={() => void check()}>{t('核对默认参考')}</WorkbenchButton>
    {pending && <small>{t('正在核对定妆照')}</small>}
    {failure && <small role="alert">{failure}</small>}
    {!pending && looks && <>
      {looks.length > 1 && <Select aria-label={t('选择定妆套别')} placeholder={t('选择定妆套别')}
        disabled={disabled} value={chosen} onChange={choose} style={{ width: '100%' }} virtual={false}
        options={looks.map(l => ({ value: l.id, label: l.name + ' · ' + l.id }))} />}
      {(!looks.length || (look && !matches.length)) && <small>{t('没有可核实的默认参考')}</small>}
      {!defaults.length && matches.length > 1 && <small>{t('多张形象符合，请明确指定图片')}</small>}
      {look && (defaults.length || matches.length !== 1 ? defaults : matches).map(image => <div key={image.id}>
        {look.name} · {t(angleLabels[image.view_angle])} · {image.file_id}
        {!defaults.length && replace(image.file_id, t('采用唯一形象'))}
        {image.is_primary && replace(image.file_id, t('采用主图'))}
        {image.is_view_default && image.view_angle !== 'UNKNOWN' && replace(image.file_id, t('采用视角默认图'))}
      </div>)}
    </>}
  </>
}
