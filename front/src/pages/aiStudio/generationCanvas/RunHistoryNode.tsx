import { useState } from 'react'
import { Alert } from 'antd'
import { ExpandOutlined } from '@ant-design/icons'
import type { CanvasNodeRead } from '../../../services/generated'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import { MediaPreview, PlaybackContent } from './MediaContentEditor'
import { RunInputReferences } from './RunPreview'
import { activeNode, canvasNodeStageLabels, canvasNodeStatusLabels } from './useGenerationCanvasRuntime'

export function RunHistoryNode({ node, currentResult, disabled, saving, cancelling, onSave, onCancel, onCopy }: {
  node: CanvasNodeRead; currentResult: boolean; disabled: boolean; saving: string; cancelling: boolean
  onSave: (node: CanvasNodeRead, position: number) => void; onCancel: () => void; onCopy: (text: string) => void
}) {
  const uiText = useUiText()
  const [position, setPosition] = useState<number>()
  const [fullImage, setFullImage] = useState(false)
  const [inputOpen, setInputOpen] = useState(false)
  const [playerOpen, setPlayerOpen] = useState(false)
  const active = activeNode(node)
  const outputs = active ? [] : node.outputs
  const available = outputs.map((output, index) => ({ output, index })).filter(({ output }) =>
    output.available !== false && (output.file_id || output.text))
  const selected = available.find(item => item.index === position) || available[0]
  const output = selected?.output
  const text = output?.text || (output ? '' : node.text)
  const file = output?.file_id
  const type = output && ({ text: '文本', image: '图片', video: '视频', audio: '音频' } as const)[output.modality]
  const saveable = selected && output && ['text', 'image', 'video'].includes(output.modality)
  const canCancel = active && node.stage !== 'cancelling' && !cancelling
  const status = node.stage === 'cancelling' || cancelling ? uiText("取消中，等待任务终态") : uiText(canvasNodeStatusLabels[node.status] || node.status)
  const params = node.basis?.model?.params
  const spec = [params?.ratio ?? params?.target_ratio, params?.resolution ?? params?.resolution_profile,
    typeof params?.seconds === 'number' ? uiText("{{value}} 秒", { value: params.seconds }) : undefined,
    typeof params?.count === 'number' ? uiText("{{value}} 份产物", { value: params.count }) : undefined].filter(Boolean)
  return <section id={`run-history-node-${node.id}`} data-history-node={node.id} tabIndex={-1} className="generation-history-node" aria-label={uiText("运行成果")}>
    <div className="generation-history-line">
      <strong role="status">{status}{active && typeof node.progress === 'number' && ` · ${node.progress}%`}</strong>
      {canCancel && !disabled && <WorkbenchButton variant="quiet" onClick={onCancel}>{uiText("取消运行")}</WorkbenchButton>}
    </div>
    {active && node.stage !== 'cancelling' && !cancelling && canvasNodeStageLabels[node.stage] && node.stage !== node.status
      && <small>{uiText(canvasNodeStageLabels[node.stage])}</small>}
    {node.error_message && <Alert showIcon type="error" message={uiText(node.error_message)} />}
    {currentResult && <small>{uiText("当前正式输出")}</small>}
    {!active && node.status !== 'succeeded' && (node.text || outputs.length > 0) && <small>{uiText("未完成成果，未替换原正式输出")}</small>}
    {available.length > 1 && <div className="generation-history-outputs" aria-label={uiText("选择历史成果")}>
      {available.map(({ output: item, index }) => <WorkbenchButton key={index} variant="quiet"
        aria-pressed={index === selected?.index} aria-label={uiText("预览输出 {{value1}}", { value1: index + 1 })} onClick={() => { setPosition(index); setPlayerOpen(false) }}>
        {item.modality === 'image' && item.file_id && <img src={buildFileDownloadUrl(item.file_id)} alt="" loading="lazy" />}
        {index + 1}
      </WorkbenchButton>)}
    </div>}
    {file && output && <section aria-label={uiText("历史成果 {{value1}}", { value1: selected!.index + 1 })} className="generation-history-media">
      {output.modality === 'image' ? <>
        <MediaPreview key={file} fileId={file} type="image" />
        <WorkbenchIconButton label={uiText("打开完整图片")} icon={<ExpandOutlined />} variant="quiet" onClick={() => setFullImage(true)} />
        <WorkbenchModal title={uiText("图片预览")} open={fullImage} onCancel={() => setFullImage(false)} footer={null} destroyOnHidden>
          <img className="generation-history-full-image" src={buildFileDownloadUrl(file)} alt={uiText("完整图片")} />
        </WorkbenchModal>
      </> : (output.modality === 'video' || output.modality === 'audio') && <>
        <WorkbenchButton variant="quiet" aria-expanded={playerOpen} onClick={() => setPlayerOpen(!playerOpen)}>
          {playerOpen ? uiText("收起播放器") : output.modality === 'video' ? uiText("播放视频") : uiText("播放音频")}
        </WorkbenchButton>
        {playerOpen && <PlaybackContent key={file} fileId={file} type={output.modality} />}
      </>}
    </section>}
    {text && <section aria-label={uiText("历史累计正文")}>
      <CanvasTextPreview text={text} label={uiText("历史正文")} lines={4} />
    </section>}
    {(text || saveable && !disabled) && <div className="generation-history-actions">
      {text && <WorkbenchButton variant="quiet" onClick={() => onCopy(text)}>{uiText("复制正文")}</WorkbenchButton>}
      {saveable && !disabled && <WorkbenchButton disabled={!!saving} loading={saving === `${node.id}:${selected.index}`}
        onClick={() => onSave(node, selected.index)}>{uiText("另存为{{type}}内容卡", { type: uiText(type!) })}</WorkbenchButton>}
    </div>}
    {outputs.length > 0 && !available.length && !text && <small>{uiText("成果暂不可预览")}</small>}
    <details onToggle={event => setInputOpen(event.currentTarget.open)}><summary>{uiText("本次输入")}</summary>
      {inputOpen && <div className="generation-history-input">
        <strong>{node.basis?.model?.name || uiText("未记录")}</strong>
        {spec.length > 0 && <small>{spec.join(' · ')}</small>}
        {node.basis?.input?.text && <section aria-label={uiText("历史实际输入")}><CanvasTextPreview text={node.basis.input.text} label={uiText("历史输入")} lines={3} /></section>}
        {node.basis?.input && <RunInputReferences input={node.basis.input} regionLabel={node.basis.input.video_media ? uiText("历史视频用途") : undefined} />}
        {node.basis?.subject_warnings?.map((message: string, index: number) => <small key={index}>{uiText(message)}</small>)}
      </div>}
    </details>
    <details><summary>{uiText("技术明细")}</summary>
      <pre>{JSON.stringify({ run_id: node.run_id, node_id: node.id, card_id: node.card_id, task_id: node.task_id,
        result_set_id: node.result_set_id, outputs: node.outputs.map(item => item.file_id), error_code: node.error_code,
        model: node.basis?.model, video_media: node.basis?.input?.video_media, mapping: node.basis?.input?.mapping,
        provider_receipt: node.provider_receipt }, null, 2)}</pre>
    </details>
  </section>
}
