import { useEffect, useState } from 'react'
import { Checkbox, Flex } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument, ImageModelCard, ShotDesignCard, ShotProduction, VideoModelCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { positionDraft } from './positionDraft'
import { useCanvasModelDetails } from './useCanvasModelDetails'
import { productionLabels } from './ShotProductions'
import type { ApplyArrangement } from './ShotPositions'
import { videoChanges } from './VideoPlanUpdate'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'

type Props = {
  document: CanvasDocument; shot: ShotDesignCard; targets: ShotProduction[]
  onChange: ApplyArrangement; close: () => void; locate: (id: string, write: boolean | 'smart') => void
}

// 批量仅填空白正文。按用户打开窗口时的输入核对每一项，布局移动不影响采用。
export function BatchWriting({ document, shot, targets, onChange, close, locate }: Props) {
  const t = useUiText()
  const { read, details } = useCanvasModelDetails(true)
  const [excluded, setExcluded] = useState<string[]>([])
  const positions = shot.production_positions ?? []
  const changes = videoChanges(document, shot)
  const rows = targets.map(link => {
    const id = link.model_card_id
    const index = positions.findIndex(item => item.position_id === link.position_id)
    const plan = positions[index]?.video_plan
    const card = document.cards?.find((item): item is VideoModelCard | ImageModelCard =>
      item.id === id && (item.type === 'model.video' || item.type === 'model.image'))
    const video = card?.type === 'model.video' ? card as VideoModelCard : undefined
    const model = card?.model_id
    const option = model ? details.get(model)?.option : undefined
    const capability = option?.capability
    const imageMode = capability?.image_modes?.text_to_image
    const image = card?.type === 'model.image' ? (card as ImageModelCard).config : undefined
    const sizes = imageMode?.resolution_profiles[image?.resolution_profile ?? imageMode.default_resolution_profile]
    const config = video?.config
    const summary = [option?.name ?? model, config?.seconds && config.seconds + ' ' + t('秒'),
      config?.ratio ?? image?.target_ratio, config?.resolution ?? image?.resolution_profile,
      typeof config?.audio === 'boolean' && t(config.audio ? '有声' : '无声')].filter(Boolean).join(' · ')
    const pending = !!model && !details.has(model)
    const configured = capability && !option?.unavailable_reason && (video
      ? plan && plan.model_id === model && plan.mode === 'text_to_video' && !plan.first_frame &&
        !video.generated_prompt && video.video_intent !== 'edit' && !changes.some(item => item.index === index) &&
        capability.video_modes?.text_to_video?.supported && JSON.stringify(video.config) === JSON.stringify(plan.config) &&
        JSON.stringify(capability.video_modes.text_to_video) === JSON.stringify(plan.capability.video_modes?.text_to_video)
      : imageMode?.supported && imageMode.max_count >= 1 && image?.count === 1 && sizes && (!image.target_ratio || !!sizes[image.target_ratio]))
    const draft = card && positionDraft(document, card, video?.config?.seconds)
    const basis = JSON.stringify([link, card?.model_id, card?.config, draft, plan])
    return { id, card, index, model, plan, summary, configured, pending, draft, basis, link }
  })
  const [initial] = useState(() => new Map(rows.map(row => [row.id, row.basis])))
  const models = JSON.stringify([...new Set(rows.map(row => row.model).filter(Boolean))])
  useEffect(() => { for (const id of JSON.parse(models)) void read(id, false) }, [models, read])
  const candidates = rows.flatMap(({ id, card, draft, configured, basis }) =>
    configured && initial.get(id) === basis && card && draft && 'text' in draft ? [{ id, card, text: draft.text }] : [])
  const selected = candidates.filter(({ id }) => !excluded.includes(id))
  return <>
    {rows.map(({ id, index, plan, summary, configured, pending, draft, basis, link }) => {
      const candidate = candidates.find(item => item.id === id)
      const issue = initial.get(id) !== basis ? '输入已变化，请重新核对'
        : pending ? '正在加载' : !configured ? '请先核对模型能力、参数和已有生成记录'
        : draft && 'issue' in draft ? draft.issue : ''
      return <Flex vertical gap="small" key={id}>
        <Flex wrap gap="small">
          <WorkbenchButton onClick={() => locate(id, (!plan || !!configured) && initial.get(id) === basis)}>
            {t(productionLabels[link.role])} {index >= 0 && index + 1} · {id.slice(0, 8)}
          </WorkbenchButton>
          <WorkbenchButton disabled={!configured || initial.get(id) !== basis} onClick={() => locate(id, 'smart')}>
            {t('智能编写')}
          </WorkbenchButton>
        </Flex>
        <small>{summary}</small>
        {issue && <span>{t(issue)}</span>}
        {candidate && <>
          <Checkbox checked={!excluded.includes(id)} onChange={event => setExcluded(event.target.checked
            ? excluded.filter(value => value !== id) : [...excluded, id])}>{t('按设计编写')}</Checkbox>
          <CanvasTextPreview text={candidate.text} label={t('按设计编写')} />
        </>}
      </Flex>
    })}
    <WorkbenchButton variant="primary" disabled={!selected.length} onClick={() => {
      const cards = selected.map(({ card, text }) => ({ ...card, prompt: { segments: [{ id: crypto.randomUUID(), kind: 'text' as const, text }] } }))
      onChange(positions, { cards, productions: shot.productions, updateExisting: true })
      close()
    }}>{t('采用所选正文')}</WorkbenchButton>
  </>
}
