import { useState } from 'react'
import { Alert, Image, Input } from 'antd'
import type { CandidateEditSource, PortraitEditSource, AppearanceCandidateRequest } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { AssetGenerationDialog } from './AssetGenerationDialog'
import { portraitViewNames, useCandidateViews } from './CandidateViews'

/** 独立核对单图编辑能力，不能带入普通生成的模板、参考列表或视角。 */
export function CandidateEditDialog({ source, actor, initial, busy, error, onSubmit, onClose }: {
  source: CandidateEditSource | PortraitEditSource
  actor?: { id: string; name: string }
  initial: string
  busy: boolean
  error: string
  onSubmit: (body: AppearanceCandidateRequest) => void
  onClose: () => void
}) {
  const t = useUiText()
  const [instruction, setInstruction] = useState(initial)
  const { model, warning, valid } = useCandidateViews(1)
  const portrait = 'image_id' in source
  const unsupported = model && !model.effective_image_modes?.edit?.supported
  return <AssetGenerationDialog label="" references={false} editing open generating={busy} dirty={false}
    disabled={!valid || unsupported || !instruction.trim()} error={error} onCancel={onClose}
    onGenerate={() => onSubmit({
      appearance: instruction.trim(), edit_source: source, source_actor_id: portrait ? actor?.id : undefined,
      expected_model_id: model?.model_id, expected_model_name: model?.model_name,
    })}>
    <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
      <p>{t('局部修改仅处理当前一张图片，原图保留。')}</p>
      {portrait ? <p>{actor?.name} · {actor?.id} · {t(portraitViewNames[source.view_angle])} #{source.image_id}</p>
        : <p>{t('原图任务')} · {source.task_id}</p>}
      <Image width={160} src={buildFileDownloadUrl(source.file_id)} alt={t('原图')} />
      <label>{t('修改要求')}
        <Input.TextArea aria-label={t('修改要求')} value={instruction} maxLength={8000} rows={3}
          disabled={busy} onChange={event => setInstruction(event.target.value)} />
      </label>
      {model && <p>{model.model_name} · {t('目标比例')} 1:1 · {portrait ? t('{{count}} 张', { count: 1 }) : t('外貌候选 · 1 张辨识图')}</p>}
      <p>{portrait ? t('成功图片直接加入指定演员档案，已有主图和视角默认保持不变。') : t('仅生成候选，选图确认后才创建演员。')}</p>
      {(unsupported || warning) && <Alert type="warning" message={unsupported ? t('当前模型不支持局部修改') : warning} />}
    </div>
  </AssetGenerationDialog>
}
