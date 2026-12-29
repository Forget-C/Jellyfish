import { useState } from 'react'
import type { ReactNode } from 'react'
import { Alert } from 'antd'
import { CopyOutlined, ExpandOutlined, PlayCircleOutlined } from '@ant-design/icons'
import type { CanvasNodeRead } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import { MediaPreview, PlaybackContent } from './MediaContentEditor'
import { CancellationStatus } from './CancellationStatus'
import { RunInputReferences } from './RunPreview'
import { activeNode, canvasNodeLabel } from './useGenerationCanvasRuntime'

const contentTypes = { text: '文本', image: '图片', video: '视频' } as const

export function RunHistoryNode({ notes, node, currentResult, disabled, saving, cancelling, feedback, onSave, onCancel, onWait, onCopy }: {
  notes?: Record<string, string> | null
  node: CanvasNodeRead; currentResult: boolean; disabled: boolean; saving: string; cancelling: boolean; feedback?: ReactNode
  onSave: (node: CanvasNodeRead, position: number) => void; onCancel: () => void; onWait: () => void; onCopy: (text: string) => void
}) {
  const uiText = useUiText()
  const [position, setPosition] = useState<number>()
  const [fullImage, setFullImage] = useState(false)
  const [inputOpen, setInputOpen] = useState(false)
  const [playerOpen, setPlayerOpen] = useState(false)
  const active = activeNode(node)
  const available = active ? [] : node.outputs.map((output, index) => ({ output, index })).filter(({ output }) =>
    output.available !== false && (output.file_id || output.text))
  const selected = available.find(item => item.index === position) || available[0]
  const output = selected?.output
  const text = output ? output.text : node.text
  const image = output?.modality === 'image' ? output.file_id : undefined
  const playerType = output?.modality === 'video' || output?.modality === 'audio' ? output.modality : undefined
  const playableFile = playerType ? output?.file_id : undefined
  const type = output && output.modality !== 'audio' ? contentTypes[output.modality] : undefined
  const hasResult = !!(text || image || playableFile)
  const pendingCancel = node.stage === 'cancelling' || cancelling
  const unknown = node.stage === 'submission_unknown'
  const originalTask = node.basis?.acknowledge_duplicate_charge_for_task_id
  const canCancel = active && !pendingCancel && !disabled
  const canSave = !!(selected && type && !disabled)
  const status = pendingCancel ? uiText("取消中") : active && node.stage === 'archiving'
    ? uiText("归档中") : uiText(canvasNodeLabel(node) || node.status)
  const error = node.status === 'cancelled' && node.error_message === '画布运行取消' ? undefined : node.error_message
  const params = node.basis?.model?.params
  const input = node.basis?.input
  const settings = [params?.ratio ?? params?.target_ratio, params?.resolution ?? params?.resolution_profile,
    typeof params?.seconds === 'number' ? uiText("{{value}} 秒", { value: params.seconds }) : undefined,
    typeof params?.count === 'number' ? uiText("{{value}} 份产物", { value: params.count }) : undefined].filter(Boolean)
  const inputWarnings: string[] = node.basis?.subject_warnings || []
  const hasInput = settings.length > 0 || !!(input?.text || input?.video_media || input?.media?.length || inputWarnings.length)
  const diagnostics = [
    [uiText("运行编号"), node.run_id], [uiText("节点编号"), node.id],
    [uiText("任务编号"), node.task_id], [uiText("错误代码"), node.error_code],
  ].filter(([, value]) => value)

  return <section id={`run-history-node-${node.id}`} data-history-node={node.id} tabIndex={-1} className="generation-history-node" aria-label={uiText("运行成果")}>
    <div className="generation-history-line">
      <strong role="status">{status}{active && typeof node.progress === 'number' && ` · ${node.progress}%`}</strong>
      {currentResult && <small className="generation-history-badge">{uiText("当前正式输出")}</small>}
      {!currentResult && node.status === 'succeeded' && !node.current_output_updated && (image || playerType === 'video') &&
        <small className="generation-history-badge">{uiText("输入或发布条件有变，本次结果仅入历史")}</small>}
      {!active && node.status !== 'succeeded' && hasResult && <small className="generation-history-badge">{uiText("部分成果")}</small>}
    </div>
    {node.outputs.map((item, index) => {
      const state = item.file_id && node.output_deletions?.[item.file_id]
      const note = item.file_id && notes?.[item.file_id]
      return state && <div key={index}>
        <p>{uiText('结果 {{index}}', { index: index + 1 })} · {uiText(state === 'deleted' ? '原件已删除' : '原件正在删除')}</p>
        {note && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{note}</p>}
      </div>
    })}
    {hasResult && <div className="generation-history-result">
      {image && <div className="generation-drawer-media generation-history-media"><MediaPreview key={image} fileId={image} type="image" /></div>}
      {playableFile && playerType && <div className="generation-drawer-media generation-history-media" data-player-open={playerOpen}>
        <WorkbenchButton variant="quiet" aria-expanded={playerOpen} icon={playerOpen ? undefined : <PlayCircleOutlined />}
          onClick={() => setPlayerOpen(!playerOpen)}>
          {playerOpen ? uiText("收起播放器") : playerType === 'video' ? uiText("播放视频") : uiText("播放音频")}
        </WorkbenchButton>
        {playerOpen && <PlaybackContent key={playableFile} fileId={playableFile} type={playerType} />}
      </div>}
      {text && <section aria-label={uiText("历史累计正文")} className="generation-history-text">
        <CanvasTextPreview text={text} label={uiText("历史正文")} />
      </section>}
    </div>}
    {available.length > 1 && <div role="group" aria-label={uiText("选择历史成果")} className="generation-history-outputs">
      {available.map(({ output: item, index }) => <WorkbenchButton key={index} variant="quiet"
        aria-pressed={index === selected?.index} aria-label={uiText("预览输出 {{value1}}", { value1: index + 1 })}
        onClick={() => { setPosition(index); setPlayerOpen(false) }}>
        {item.modality === 'image' && item.file_id && <img src={buildFileDownloadUrl(item.file_id)} alt="" loading="lazy" />}
        {index + 1}
      </WorkbenchButton>)}
    </div>}
    {!hasResult && !error && !active && !node.output_deletions && <p className="generation-history-empty">{node.outputs.length ? uiText("成果暂不可预览") : uiText("暂无成果")}</p>}
    {(text || image || canSave || canCancel) && <WorkbenchDialogActions className="generation-history-actions" secondary={<>
      {text && <WorkbenchButton variant="quiet" icon={<CopyOutlined />} onClick={() => onCopy(text)}>{uiText("复制正文")}</WorkbenchButton>}
      {image && <WorkbenchButton variant="quiet" icon={<ExpandOutlined />} onClick={() => setFullImage(true)}>{uiText("打开完整图片")}</WorkbenchButton>}
    </>}>
      {canSave && selected && type && <WorkbenchButton variant="primary" disabled={!!saving} loading={saving === `${node.id}:${selected.index}`}
        onClick={() => onSave(node, selected.index)}>{uiText("另存为{{type}}内容卡", { type: uiText(type) })}</WorkbenchButton>}
      {canCancel && unknown && <WorkbenchButton variant="quiet" onClick={onWait}>{uiText("继续等待")}</WorkbenchButton>}
      {canCancel && <WorkbenchButton variant="quiet" onClick={onCancel}>{uiText(unknown ? "停止跟踪" : "取消运行")}</WorkbenchButton>}
    </WorkbenchDialogActions>}
    {node.task_id && (node.status === 'cancelled' || node.stage === 'cancelling') &&
      <CancellationStatus key={node.id} node={node} />}
    {feedback}
    {image && <WorkbenchModal title={uiText("图片预览")} open={fullImage} onCancel={() => setFullImage(false)} footer={null} destroyOnHidden>
      <img className="generation-history-full-image" src={buildFileDownloadUrl(image)} alt={uiText("完整图片")} />
    </WorkbenchModal>}
    {originalTask && <p>{uiText("已承担重复计费风险并另行授权")} · {originalTask}</p>}
    {unknown && <p>{uiText("停止跟踪无法保证远端取消。若要另做一次，请停止跟踪后重新单卡预检。")}</p>}
    {error && <Alert showIcon type={node.status === 'blocked' ? 'warning' : 'error'} message={<CanvasTextPreview text={uiText(error)} label={uiText("失败原因")} lines={2} />} />}
    <div className="generation-history-disclosures">
      {hasInput && <details onToggle={event => setInputOpen(event.currentTarget.open)}>
        <summary>{uiText("本次输入")}</summary>
        {inputOpen && <div className="generation-history-input">
          {settings.length > 0 && <small>{settings.join(' · ')}</small>}
          {input?.text && <section aria-label={uiText("历史实际输入")}><CanvasTextPreview text={input.text} label={uiText("历史输入")} lines={3} /></section>}
          {input && <RunInputReferences historical input={input} regionLabel={input.video_media ? uiText("历史视频用途") : undefined} />}
          {[...new Set(inputWarnings)].filter(warning => warning !== error).map(warning => <small key={warning}>{uiText(warning)}</small>)}
        </div>}
      </details>}
      <details><summary>{uiText("技术明细")}</summary>
        <dl>{diagnostics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </details>
    </div>
  </section>
}
