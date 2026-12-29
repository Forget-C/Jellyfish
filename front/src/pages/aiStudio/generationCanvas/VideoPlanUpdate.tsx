import { useState } from 'react'
import { Flex } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import type { AppliedVideoConfig, CanvasDocument, ShotDesignCard, ShotVideoPlan, VideoModelCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import type { ApplyArrangement } from './ShotPositions'

export function appliedVideo({ model_id, config, first_frame }: ShotVideoPlan): AppliedVideoConfig {
  return { model_id, config, first_frame }
}

// 只比较计划实际改变的字段。没有可靠依据时保留整张卡，绝不从当前值补造旧依据。
function reconcile(document: CanvasDocument, card: VideoModelCard, plan: ShotVideoPlan, prior?: AppliedVideoConfig | null, adopt = false, preview = false) {
  if (!prior && !adopt) return '缺少上次应用依据'
  const config = { ...card.config }
  let changed = false
  for (const key of ['seconds', 'resolution', 'ratio', 'audio'] as const) {
    const value = plan.config[key]
    if (value === null || value === undefined || (!adopt && value === prior?.config[key])) continue
    if (!adopt && config[key] !== prior?.config[key]) return '参数已手改'
    Object.assign(config, { [key]: value })
    changed = true
  }
  const next = { ...card, config }
  if (adopt || plan.model_id !== prior?.model_id) {
    next.model_id = plan.model_id
    changed = true
  }
  const frame = plan.first_frame
  const old = prior?.first_frame
  const valid = (source: typeof frame) => !source || document.cards?.some(item => item.id === source.card_id &&
    item.type === 'content.image' && 'file_id' in item && item.file_id === source.file_id && !item.uploading)
  if (!valid(frame) || !valid(old)) return '首帧来源已变化'
  const bindings = card.input_bindings ?? []
  const first = bindings.filter(item => item.input_port === 'first_frame')
  const binding = first[0]
  const previous = adopt ? binding?.source.card_id : old?.card_id
  if (previous !== frame?.card_id || old?.file_id !== frame?.file_id) {
    if (first.length !== Number(!!previous) || binding && (binding.source.canvas_id !== document.id ||
      binding.source.card_id !== previous || binding.source.position !== 0 || binding.source.port_id !== 'image' ||
      binding.prompt_owned || card.prompt?.segments?.some(item => item.kind === 'reference' && item.binding_id === binding.id))) {
      return '首帧已调整或正文正在引用'
    }
    next.input_bindings = bindings.filter(item => item !== binding)
    if (frame) next.input_bindings.splice(binding ? bindings.indexOf(binding) : bindings.length, 0, {
      id: binding?.id ?? (preview ? '' : crypto.randomUUID()), input_port: 'first_frame',
      source: { canvas_id: document.id, card_id: frame.card_id, port_id: 'image', position: 0 },
    })
    changed = true
  }
  if (!changed) return
  if (!adopt && card.model_id !== prior?.model_id) return '模型已手改'
  return next
}

// 调整展示顺序不能改变规划的更新目标。多次尝试没有唯一应用依据时由用户指定。
export function plannedAttempt(shot: ShotDesignCard, id: string) {
  const links = (shot.productions || []).filter(item => item.position_id === id)
  const applied = links.filter(item => item.applied_video)
  return links.length === 1 ? links[0] : applied.length === 1 ? applied[0] : undefined
}

export function videoChanges(document: CanvasDocument, shot: ShotDesignCard, targets: Record<string, string> = {}) {
  const productions = shot.productions || []
  const positions = shot.production_positions || []
  return positions.flatMap(({ video_plan, position_id }, index) => {
    if (!video_plan) return []
    // 与只规划入口一致，额外尝试不参与。
    const link = plannedAttempt(shot, position_id) || productions.find(item =>
      item.position_id === position_id && item.model_card_id === targets[position_id])
    if (!link) return []
    const at = productions.indexOf(link)
    const card = document.cards?.find((item): item is VideoModelCard => item.id === link?.model_card_id && item.type === 'model.video')
    if (!card) return []
    const result = reconcile(document, card, video_plan, link.applied_video, false, true)
    if (!result) return []
    const proposal = appliedVideo(video_plan)
    const source = card.input_bindings?.find(item => item.input_port === 'first_frame')?.source
    const image = document.cards?.find(item => item.id === source?.card_id)
    const current = { model_id: card.model_id, config: card.config ?? {}, first_frame: source && {
      card_id: source.card_id, file_id: image && 'file_id' in image ? image.file_id : null,
    } }
    const values = (item?: typeof current | AppliedVideoConfig | null) => item && [
      item.model_id, item.config.seconds, item.config.ratio, item.config.resolution, item.config.audio,
      item.first_frame?.card_id, item.first_frame?.file_id,
    ]
    const basis = link.applied_video
    const signature = JSON.stringify([values(basis), values(current), values(proposal)])
    const conflict = typeof result === 'string'
    if (conflict && signature === link.kept_video) return []
    return [{ index, at, position_id, card, video_plan, result, proposal, current, basis, signature, conflict }]
  })
}

export function VideoPlanUpdate({ document, shot, onChange, close }: {
  document: CanvasDocument; shot: ShotDesignCard; onChange: ApplyArrangement; close: () => void
}) {
  const t = useUiText()
  const [choices, choose] = useState<Record<string, 'keep' | 'apply' | 'defer'>>({})
  const [targets, setTargets] = useState<Record<string, string>>({})
  let kept = 0
  const productions = [...(shot.productions || [])]
  const cards: VideoModelCard[] = []
  const positions = shot.production_positions || []
  const rows = videoChanges(document, shot, targets).map(({ index, at, position_id, card, video_plan, result, proposal, current, basis, signature }) => {
    const conflict = typeof result === 'string'
    const link = productions[at]
    const key = JSON.stringify([position_id, card.id, signature])
    const choice = choices[key]
    const candidate = reconcile(document, card, video_plan, basis, conflict)
    if (conflict && choice === 'keep') {
      kept++
      productions[at] = { ...link, kept_video: signature }
    } else if ((!conflict || choice === 'apply') && candidate && typeof candidate !== 'string') {
      cards.push(candidate)
      productions[at] = { ...link, applied_video: proposal, kept_video: undefined }
    }
    const describe = (item?: typeof current | AppliedVideoConfig | null) => item
      ? [item.model_id, typeof item.config.seconds === 'number' && item.config.seconds + 's', item.config.ratio,
        item.config.resolution, typeof item.config.audio !== 'boolean' ? '' : t(item.config.audio ? '有声' : '静音'),
        item.first_frame && t('首帧') + ' ' + item.first_frame.card_id + ' / ' + item.first_frame.file_id].filter(Boolean).join(' · ')
      : t('缺少上次应用依据')
    return <Flex vertical key={position_id} role="group" aria-label={card.id} style={{ overflowWrap: 'anywhere' }}>
      <strong>{t('位置')} {index + 1} · {card.id.slice(0, 8)} · {conflict
        ? t(choice === 'apply' ? '采用整组' : choice === 'keep' ? '保留手改' : '需核对，保留现值') + ' · ' + t(result) : t('更新配置')}</strong>
      <div>{t('发起依据')} · {describe(basis)}</div>
      <div>{t('最新状态')} · {describe(current)}</div>
      <div>{t('本次提案')} · {describe(proposal)}</div>
      {conflict && <Flex gap="small" wrap>
        <WorkbenchButton aria-pressed={choice === 'keep'} variant={choice === 'keep' ? 'secondary' : 'quiet'}
          onClick={() => choose({ ...choices, [key]: 'keep' })}>{t('保留手改')}</WorkbenchButton>
        <WorkbenchButton aria-pressed={choice === 'apply'} variant={choice === 'apply' ? 'secondary' : 'quiet'}
          disabled={!candidate || typeof candidate === 'string'}
          onClick={() => choose({ ...choices, [key]: 'apply' })}>{t('采用整组')}</WorkbenchButton>
        <WorkbenchButton aria-pressed={choice === 'defer'} variant={choice === 'defer' ? 'secondary' : 'quiet'}
          onClick={() => choose({ ...choices, [key]: 'defer' })}>{t('暂缓')}</WorkbenchButton>
        {typeof candidate === 'string' && result !== candidate && t(candidate)}
      </Flex>}
    </Flex>
  })
  return <WorkbenchModal open title={t('更新配置')} onCancel={close} width={520} footer={<WorkbenchDialogActions secondary={null}>
    <WorkbenchButton onClick={close}>{t('取消')}</WorkbenchButton>
    <WorkbenchButton variant="primary" disabled={!cards.length && !kept} onClick={() => {
      onChange(positions, { cards, productions, updateExisting: true })
      close()
    }}>{kept && !cards.length ? t('确认保留') : t('确认更新 {{total}} 张', { total: cards.length })}</WorkbenchButton>
  </WorkbenchDialogActions>}>
    <Flex vertical gap="small">
      {t('按已有规划更新视频卡，保留正文和额外尝试。制作前请重新预检。')}
      {positions.map(({ position_id, video_plan }, i) => {
        const links = productions.filter(item => item.position_id === position_id)
        if (!video_plan || links.length < 2 || plannedAttempt(shot, position_id)) return null
        return <Flex key={position_id} wrap gap="small">
          {t('位置')} {i + 1} · {t('请选择更新目标')}
          {links.map(link => <WorkbenchButton key={link.model_card_id} aria-pressed={targets[position_id] === link.model_card_id}
            onClick={() => setTargets({ ...targets, [position_id]: link.model_card_id })}>
            {document.display_titles?.['card:' + link.model_card_id]} · {link.model_card_id}
          </WorkbenchButton>)}
        </Flex>
      })}
      {rows}
      {!cards.length && t('没有可自动更新的配置')}
    </Flex>
  </WorkbenchModal>
}
