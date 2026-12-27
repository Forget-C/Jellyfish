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
function reconcile(document: CanvasDocument, card: VideoModelCard, plan: ShotVideoPlan, prior?: AppliedVideoConfig | null) {
  if (!prior) return '缺少上次应用依据'
  const config = { ...card.config }
  let changed = false
  for (const key of ['seconds', 'resolution', 'ratio', 'audio'] as const) {
    const value = plan.config[key]
    if (value === null || value === undefined || value === prior.config[key]) continue
    if (config[key] !== prior.config[key]) return '参数已手改'
    Object.assign(config, { [key]: value })
    changed = true
  }
  const next = { ...card, config }
  if (plan.model_id !== prior.model_id) {
    if (card.model_id !== prior.model_id) return '模型已手改'
    next.model_id = plan.model_id
    changed = true
  }
  const frame = plan.first_frame
  const old = prior.first_frame
  const valid = (source: typeof frame) => !source || document.cards?.some(item => item.id === source.card_id &&
    item.type === 'content.image' && 'file_id' in item && item.file_id === source.file_id && !item.uploading)
  if (!valid(frame) || !valid(old)) return '首帧来源已变化'
  if (old?.card_id !== frame?.card_id || old?.file_id !== frame?.file_id) {
    const bindings = card.input_bindings ?? []
    const first = bindings.filter(item => item.input_port === 'first_frame')
    const binding = first[0]
    if (first.length !== Number(!!old) || binding && (binding.source.canvas_id !== document.id ||
      binding.source.card_id !== old?.card_id || binding.source.position !== 0 || binding.source.port_id !== 'image' ||
      binding.prompt_owned || card.prompt?.segments?.some(item => item.kind === 'reference' && item.binding_id === binding.id))) {
      return '首帧已调整或正文正在引用'
    }
    next.input_bindings = bindings.filter(item => item !== binding)
    if (frame) next.input_bindings.splice(binding ? bindings.indexOf(binding) : bindings.length, 0, {
      id: binding?.id ?? crypto.randomUUID(), input_port: 'first_frame',
      source: { canvas_id: document.id, card_id: frame.card_id, port_id: 'image', position: 0 },
    })
    changed = true
  }
  if (!changed) return
  if (card.model_id !== prior.model_id) return '模型已手改'
  return next
}

export function VideoPlanUpdate({ document, shot, onChange, close }: {
  document: CanvasDocument; shot: ShotDesignCard; onChange: ApplyArrangement; close: () => void
}) {
  const t = useUiText()
  const productions = [...(shot.productions || [])]
  const cards: VideoModelCard[] = []
  const positions = shot.production_positions || []
  const rows = positions.map(({ video_plan, position_id }, index) => {
    if (!video_plan) return null
    // 与只规划入口一致，额外尝试不参与。
    const at = productions.findIndex(item => item.position_id === position_id)
    const link = productions[at]
    const card = document.cards?.find((item): item is VideoModelCard => item.id === link?.model_card_id && item.type === 'model.video')
    if (!card) return null
    const result = reconcile(document, card, video_plan, link.applied_video)
    if (!result) return null
    if (typeof result !== 'string') {
      cards.push(result)
      productions[at] = { ...link, applied_video: appliedVideo(video_plan) }
    }
    return <div key={position_id}>{t('位置')} {index + 1} · {card.id.slice(0, 8)} · {typeof result === 'string'
      ? t('需核对，保留现值') + ' · ' + t(result) : t('更新配置')}</div>
  })
  return <WorkbenchModal open title={t('更新配置')} onCancel={close} width={520} footer={<WorkbenchDialogActions secondary={null}>
    <WorkbenchButton onClick={close}>{t('取消')}</WorkbenchButton>
    <WorkbenchButton variant="primary" disabled={!cards.length} onClick={() => {
      onChange(positions, { cards, productions, updateExisting: true })
      close()
    }}>{t('确认更新 {{total}} 张', { total: cards.length })}</WorkbenchButton>
  </WorkbenchDialogActions>}>
    <Flex vertical gap="small">
      {t('按已有规划更新视频卡，保留正文和额外尝试。制作前请重新预检。')}
      {rows}
      {!cards.length && t('没有可自动更新的配置')}
    </Flex>
  </WorkbenchModal>
}
