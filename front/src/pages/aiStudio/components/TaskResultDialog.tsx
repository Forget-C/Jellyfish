import { directionTaskLabel } from './taskCopy'
import { StoryboardTaskDialogue } from './StoryboardTaskDialogue'
import type { TaskListItemRead } from '../../../services/generated'
import { LookRegeneration } from '../assets/components/LookRegeneration'
import { LookTaskDetails } from '../assets/components/LookTaskDetails'
import { PortraitDelivery } from '../assets/components/PortraitDelivery'
import { CandidateRegeneration } from '../assets/components/CandidateRegeneration'
import { CandidateProgress, ImageCancellation, RetryPhoto } from './CandidateProgress'
import { PortraitChanges } from '../assets/components/PortraitChanges'
import { portraitViewNames } from '../assets/components/CandidateViews'
import { CandidateReferences } from '../assets/components/CandidateReferences'
import { CandidateDestinations } from './CandidateDestinations'
import { FileDeletionProgress } from '../files/components/FileDeletionProgress'
import { Alert, Descriptions, Empty, Modal, Spin, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { FilmService, type TaskDisplayField, type TaskDisplaySection, type StageUsage, type TaskUsage, type TaskResultRead } from '../../../services/generated'
import { uiText, useUiText } from '../../../uiText'
import { GenerationComparison } from '../../../components/GenerationComparison'
import { MediaPreview } from '../generationCanvas/MediaContentEditor'

const portraitParameters: Record<string, string> = {
  target_ratio: '目标比例', resolution_profile: '分辨率', count: '图片数量',
  size: '尺寸', seed: '随机种子', watermark: '水印',
}

function scalarText(value: unknown, labels?: Record<string, string>): string | undefined {
  if (typeof value === 'string' && value.trim()) return labels && Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

function fieldText(value: unknown, field: TaskDisplayField): string | undefined {
  if (Array.isArray(value)) {
    return value.map((item) => scalarText(item, field.value_labels)).filter(Boolean).join('、') || undefined
  }
  return scalarText(value, field.value_labels)
}

function fieldValue(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((record, field) => {
    if (!record || typeof record !== 'object' || !Object.prototype.hasOwnProperty.call(record, field)) return undefined
    return (record as Record<string, unknown>)[field]
  }, value)
}

function renderResultSection(section: TaskDisplaySection, result: TaskResultRead, refresh: () => void) {
  const value = result.status === 'succeeded' ? fieldValue(result.result, section.field) : undefined
  const title = uiText(section.label)
  const description = section.description ? <Typography.Text type="secondary">{uiText(section.description)}</Typography.Text> : null
  if (section.kind === 'media') {
    if (!result.outputs?.length) return null
    return <section key={section.field} className="mb-4" aria-label={title}>
      <Typography.Title level={5}>{title}</Typography.Title>
      {description}
      <ol className="space-y-2 pl-5">
        {[...result.outputs].sort((left, right) => left.ordinal - right.ordinal).map((output) => <li key={output.ordinal}>
          {output.deleted ? <FileDeletionProgress key={output.file_id} fileId={output.file_id} /> : <MediaPreview fileId={output.file_id} type={output.media_type} />}
          {output.delivery_reason === 'character_profile_retired' &&
            <Alert type="info" message={uiText("图片已归档，未写入角色相册或演员相册。")}
              description={uiText("角色档案照已停写，请前往演员详情维护档案照。")} />}
          <CandidateProgress result={result} output={output} />
          {(result.metadata?.appearance_candidate || result.metadata?.legacy_portrait) && !output.deleted && <CandidateDestinations key={output.file_id} fileId={output.file_id}
              deliveredTo={output.delivery_status === 'published' ? result.metadata.appearance_candidate?.portrait_actor_id ?? result.metadata.legacy_portrait?.entity_id : undefined} />}
          <PortraitDelivery key={result.task_id} result={result} output={output} refresh={refresh} />
        </li>)}
      </ol>
    </section>
  }
  if (section.kind === 'text') {
    const text = fieldText(value, section)
    if (!text) return null
    return <section key={section.field} aria-label={title}>
      <Typography.Title level={5}>{title}</Typography.Title>
      {description}
      <Typography.Paragraph className="whitespace-pre-wrap">{text}</Typography.Paragraph>
    </section>
  }
  if (!Array.isArray(value) || !value.length) return null
  const rows = value.flatMap((entry, index) => {
    if (!section.fields?.length) {
      const text = fieldText(entry, section)
      return text ? [<li key={index}>{text}</li>] : []
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const items = section.fields.flatMap((field) => {
      const text = fieldText(fieldValue(entry, field.field), field)
      return text ? [{
        key: field.field,
        label: <span title={field.description ? uiText(field.description) : undefined}>{uiText(field.label)}</span>,
        children: <span className="whitespace-pre-wrap">{text}</span>,
      }] : []
    })
    return items.length ? [<li key={index}><Descriptions size="small" column={1} items={items} /></li>] : []
  })
  if (!rows.length) return null
  return <section key={section.field} className="mb-4" aria-label={title}>
    <Typography.Title level={5}>{title}</Typography.Title>
    {description}
    <ol className="space-y-2 pl-5">{rows}</ol>
  </section>
}

const sourceLabels: Record<string, string> = {
  user: '用户提交', assistant: '助手发起', system: '系统任务', mcp: 'MCP',
}

const stageLabels: Record<string, string> = {
  initial: '首次生成', tool: '工具循环', structure: '结构纠错', semantic: '语义修正', retry: '失败重试', additional: '用户追加',
}

function usageSummary(stage: StageUsage) {
  const tokens = (reported = 0, estimated = 0) => estimated ? `${reported} + ${uiText('按 UTF-8 字节数估算')} ${estimated}` : reported
  return <span>
    {uiText('请求')} {stage.requests} · {uiText('工具')} {stage.tools} · {uiText('修正')} {stage.corrections} · {stage.elapsed_ms} ms
    <br />Token · {uiText('输入')} {tokens(stage.input_tokens, stage.estimated_input)} · {uiText('输出')} {tokens(stage.output_tokens, stage.estimated_output)}
    {' · '}{uiText('缓存')} {stage.cached_tokens ?? uiText('不可得')}
    {stage.unavailable ? ` · ${uiText('用量不可得')} × ${stage.unavailable}` : null}
  </span>
}

function UsageReceipt({ usage }: { usage: TaskUsage }) {
  const stages = Object.entries(usage.stages)
  return <section className="my-4">
    <Typography.Title level={5}>{uiText('任务用量')} · {usage.provider} / {usage.model} · {usage.elapsed_ms} ms</Typography.Title>
    <Descriptions size="small" column={1} items={[
      ...stages.map(([key, stage]) => ({ key, label: uiText(stageLabels[key] ?? key), children: usageSummary(stage) })),
      ...(usage.plan ? [{ key: 'plan', label: uiText('方案累计'), children: usageSummary(usage.plan) }] : []),
    ]} />
  </section>
}

/** 查看任务的历史结果，按受理时冻结的声明读取用户可见字段。 */
export function TaskResultDialog({ taskId, open = true, onClose, simplification, task, historyFileId }: {
  historyFileId?: string
  task?: TaskListItemRead
  taskId: string
  open?: boolean
  onClose: () => void
  simplification?: { current: string; basis: string | null }
}) {
  const uiText = useUiText()
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<TaskResultRead>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
    setResult(undefined)
    const request = FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
    let active = true
    void request.then((response) => {
      if (!active) return
      if (response.data) setResult(response.data)
      else setFailed(true)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false; request.cancel() }
  }, [taskId, revision])
  const taskKind = task?.task_id === result?.task_id ? task?.task_kind : undefined
  const portrait = result?.metadata?.legacy_portrait
  const candidate = result?.metadata?.appearance_candidate
  const sections = result?.presentation?.sections.map((section) => renderResultSection(section, result, () => setRevision(value => value + 1))).filter(Boolean) ?? []
  return <Modal title={uiText("任务结果")} open={open} onCancel={onClose} footer={null} centered width={660} zIndex={1400}>
    {failed ? <Alert type="error" showIcon message={uiText("任务结果加载失败")} /> : null}
    {!failed && !result ? <Spin /> : null}
    {result ? <div className="max-h-[65vh] overflow-y-auto">
      <p style={{ overflowWrap: 'anywhere' }}>#{result.task_id} · <strong>{directionTaskLabel({ taskKind, status: result.status, stage: result.stage }) ?? uiText({
        queued: '排队中', running: '运行中', succeeded: '已完成', failed: '失败', cancelled: '已取消',
      }[result.status])}</strong>{taskKind !== 'shooting_direction' && typeof result.progress === 'number' && ` · ${result.progress}%`}</p>
      {historyFileId && <div>
        {result.outputs?.filter(output => output.file_id === historyFileId).map(output =>
          <p key={output.ordinal}>{uiText('结果序号 {{value}}', { value: output.ordinal + 1 })}</p>)}
        <p>{typeof result.finished_at_ts === 'number'
          ? uiText('结束时间（UTC）') + ' ' + new Date(result.finished_at_ts * 1000).toISOString().slice(0, 19).replace('T', ' ')
          : uiText('结束时间未知')}</p>
        <p>{result.usage ? uiText('费用未知') : uiText('用量未知 · 费用未知')}</p>
      </div>}
      {result.initiator_user_id || result.operation_source || result.decision_user_id ? <Descriptions size="small" column={1}>
        {result.initiator_user_id ? <Descriptions.Item label={uiText('发起人')}>{result.initiator_user_id}</Descriptions.Item> : null}
        {result.decision_user_id ? <Descriptions.Item label={uiText('决定人')}>{result.decision_user_id}</Descriptions.Item> : null}
        {result.operation_source ? <Descriptions.Item label={uiText('执行来源')}>{uiText(sourceLabels[result.operation_source] ?? result.operation_source)}</Descriptions.Item> : null}
      </Descriptions> : null}
      {task?.task_id === result.task_id && task.task_kind === 'directing_storyboard' && task.source?.kind === 'sequence' &&
        task.source.project_id && task.source.chapter_id &&
        <StoryboardTaskDialogue taskId={taskId} projectId={task.source.project_id}
          chapterId={task.source.chapter_id} sequenceId={task.source.id} stage={task.stage} workbench={false} />}
      {portrait && <Descriptions className="my-3 whitespace-pre-wrap [overflow-wrap:anywhere]" size="small" column={1}>
        <Descriptions.Item label={uiText(portrait.asset_type === 'actor' ? '演员档案照' : '角色档案照')}>
          {portrait.entity_id} · #{portrait.slot_id} {portrait.target_removed && uiText('已移除')}
        </Descriptions.Item>
        <Descriptions.Item label={uiText('最终提示词')}>{portrait.execution_prompt}</Descriptions.Item>
        <Descriptions.Item label={uiText('图片模型')}>{portrait.model_name || portrait.model_id}</Descriptions.Item>
        <Descriptions.Item label={uiText('生成参数')}>
          {Object.entries(portrait.parameters).map(([key, value]) =>
            uiText(portraitParameters[key] ?? key) + ' ' + (typeof value === 'boolean' ? uiText(value ? '开启' : '关闭') : String(value))
          ).join(' · ')}
        </Descriptions.Item>
        {portrait.references.map((ref: { ordinal: number, file_id: string | null }) =>
          <Descriptions.Item key={ref.ordinal} label={uiText('参考图') + ' ' + (ref.ordinal + 1)}>
            {ref.file_id || uiText('不可用')}
          </Descriptions.Item>)}
      </Descriptions>}
      {portrait?.archive_task_id ? <p>{uiText('归档任务')} · {portrait.archive_task_id}</p>
        : portrait?.can_retrieve !== undefined && <RetryPhoto key={result.task_id} taskId={result.task_id} recover
            label={portrait.can_retrieve ? uiText('取回原图并重新归档') : uiText('检查留存并重新归档')} />}
      {result.look_basis && <ImageCancellation result={result} />}
      {result.look_basis && <LookTaskDetails basis={result.look_basis} />}
      {result.look_basis && result.status === 'succeeded' && <LookRegeneration key={result.task_id} taskId={result.task_id} basis={result.look_basis} />}
      {candidate ? <Descriptions className="my-3 whitespace-pre-wrap [overflow-wrap:anywhere]" size="small" column={1}>
        {candidate.actor && <Descriptions.Item label={candidate.portrait_actor_id ? uiText('补入演员档案') : uiText('参考演员')}>{candidate.actor.name} · {candidate.actor.id}</Descriptions.Item>}
        {candidate.edit_source?.task_id && <Descriptions.Item label={uiText('原图任务')}>{candidate.edit_source.task_id}</Descriptions.Item>}
        {candidate.edit_source?.image_id && <Descriptions.Item label={uiText('原图')}>#{candidate.edit_source.image_id}</Descriptions.Item>}
        <Descriptions.Item label={candidate.edit_source ? uiText('修改要求') : uiText("外貌要求")}>{candidate.appearance}</Descriptions.Item>
        <Descriptions.Item label={uiText("最终提示词")}>{candidate.execution_prompt}</Descriptions.Item>
        {candidate.view && <Descriptions.Item label={uiText('视角')}>
          {candidate.view.position}/{candidate.view.total} · {uiText(portraitViewNames[candidate.view.angle as keyof typeof portraitViewNames])}
        </Descriptions.Item>}
        <Descriptions.Item label={uiText("图片模型")}>{candidate.model_name}</Descriptions.Item>
        <Descriptions.Item label={uiText("生成参数")}>{uiText("目标比例 {{ratio}} · {{count}} 张", {
          ratio: candidate.target_ratio, count: candidate.count,
        })}</Descriptions.Item>
      </Descriptions> : null}
      <PortraitChanges changes={candidate?.portrait_changes} />
      {candidate?.references && <CandidateReferences value={candidate.references} />}
      {portrait?.execution_prompt && result.status === 'succeeded' && <CandidateRegeneration key={result.task_id} taskId={result.task_id} legacy />}
      {candidate?.direction && result.status === 'succeeded' && <CandidateRegeneration key={result.task_id} taskId={result.task_id} />}
      {!candidate && result.stage === 'submission_unknown' && <Alert type="warning" showIcon
        message={uiText('外发受理未知，请先核实原任务。再次生成可能重复消耗。')} />}
      {result.error ? <Alert className="mb-4" type="error" showIcon message={candidate ? uiText(result.error) : result.error} /> : null}
      {result.partial_result ? <section>
        <Typography.Title level={5}>{uiText("未完成正文")}</Typography.Title>
        <Typography.Paragraph className="whitespace-pre-wrap">{result.partial_result.text}</Typography.Paragraph>
      </section> : null}
      {typeof result.result?.reused_batches === 'number' && <Typography.Paragraph>
        {uiText('复用已完成批次')} × {result.result.reused_batches} · {uiText('请求')} 0
      </Typography.Paragraph>}
      {result.usage ? <UsageReceipt usage={result.usage} /> : null}
      {simplification && result.operation_key === 'script_simplify' && typeof result.result?.simplified_script_text === 'string' &&
        <GenerationComparison targetId={taskId} subject={uiText('精简结果')} {...simplification} result={result.result.simplified_script_text} />}
      {!result.outputs?.length && <CandidateProgress result={result} />}
      {sections}
      {!sections.length && !result.partial_result && !result.usage ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={uiText("暂无可读结果")} /> : null}
    </div> : null}
  </Modal>
}
