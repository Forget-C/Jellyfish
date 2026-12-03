import { useState, type ReactNode, type Ref } from 'react'
import { AudioOutlined, ExpandOutlined, FileTextOutlined, PictureOutlined, VideoCameraOutlined } from '@ant-design/icons'
import { Select, theme } from 'antd'
import type { CanvasResolvedOutput } from '../../../services/generated'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import { MediaPreview, PlaybackContent } from './MediaContentEditor'
import { sourceKey } from './promptRules'
import './materialCandidateDetails.css'

const mediaIcons = { image: PictureOutlined, video: VideoCameraOutlined, audio: AudioOutlined, text: FileTextOutlined }
const mediaLabels = { image: '图片', video: '视频', audio: '音频', text: '文本' }

export function materialCandidateOutputLabel(output: CanvasResolvedOutput, label: string) {
  return output.payload && 'angle' in output.payload && output.payload.angle ? output.payload.angle : label
}

/** 只负责来源详情的布局与预览，各模型保留自己的用途与写入动作。 */
export function MaterialCandidateDetails({ label, status, preview, previewOptions, onSelectPreview, warning, onLocate, titleRef, children, actions }: {
  label: string
  status: string
  preview: CanvasResolvedOutput
  previewOptions: { value: string; label: string }[]
  onSelectPreview: (value: string) => void
  warning?: string
  onLocate?: () => void
  titleRef?: Ref<HTMLElement>
  children: ReactNode
  actions?: ReactNode
}) {
  const uiText = useUiText()
  const { token } = theme.useToken()
  const [imageOpen, setImageOpen] = useState(false)
  const file = preview.available === false ? undefined : preview.file_id
  const Icon = mediaIcons[preview.modality]
  return <section className="material-candidate" aria-label={uiText("素材候选详情")}>
    <header>
      <span className="material-candidate-type" role="img" aria-label={uiText(mediaLabels[preview.modality])}><Icon aria-hidden /></span>
      <strong ref={titleRef} tabIndex={titleRef ? -1 : undefined} title={label}>{label}</strong>
      <span className="material-candidate-state" style={warning ? { color: token.colorWarningText } : undefined}>{status}</span>
    </header>
    <div className="material-candidate-body">
      {previewOptions.length > 1 && <Select aria-label={uiText("选择预览")} virtual={false} value={sourceKey(preview.source)} options={previewOptions} onChange={onSelectPreview} />}
      {file && preview.modality !== 'text' ? <div className="material-candidate-media">
        {preview.modality === 'image' ? <MediaPreview key={file} fileId={file} type="image" />
          : <PlaybackContent key={file} fileId={file} type={preview.modality} />}
        {preview.modality === 'image' && <>
          <WorkbenchIconButton label={uiText("打开完整图片")} icon={<ExpandOutlined />} variant="quiet" onClick={() => setImageOpen(true)} />
          {imageOpen && <WorkbenchModal title={uiText("图片预览")} open onCancel={() => setImageOpen(false)} footer={null}>
            <img className="material-candidate-full" alt={uiText("完整图片")} src={buildFileDownloadUrl(file)} />
          </WorkbenchModal>}
        </>}
      </div> : preview.available !== false && preview.text && <CanvasTextPreview text={preview.text} label={uiText("来源内容")} lines={3} />}
      {warning && <div className="material-candidate-problem" role="status">
        <span>{warning}</span>
        {onLocate && <WorkbenchButton variant="quiet" onClick={onLocate}>{uiText("查看来源")}</WorkbenchButton>}
      </div>}
      {children}
    </div>
    {actions && <footer>{actions}</footer>}
  </section>
}
