import { PromptComparison } from './PromptComparison'
import { videoDraft, missingLine } from './videoDraft'
import { Button, Input } from 'antd'
import { createContext, useContext, useState } from 'react'
import type { PlanRead, PositionPrompt, TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { ShotChange, usePlanName } from './ShootingPlanName'

export const WritingContext = createContext<{
  start: ReturnType<typeof usePlanName>['startDirection']
  submitted: (id: string) => void
  reason?: string
  retry: () => void
} | null>(null)

/** 发送当前可见现稿，候选只通过本人任务回执查看。 */
export function PromptWriting({ draft, disabled }: { draft: PositionPrompt; disabled: boolean }) {
  const t = useUiText()
  const context = useContext(WritingContext)
  const [suggestion, setSuggestion] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [request, setRequest] = useState(() => crypto.randomUUID())
  if (!context) return null
  const { start, submitted, reason, retry } = context
  const submit = async () => {
    setPending(true)
    setError('')
    try {
      const result = await start(draft.shot_id, request, false, { storyboard: true, writing: draft, suggestion })
      if (result) {
        submitted(result.taskId)
        setSuggestion('')
        setRequest(crypto.randomUUID())
      }
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }
  return <details>
    <summary>{t('智能编写')}</summary>
    <p>{t('仅发送本位置安排、相关设计、现稿、素材说明和本次建议。最多两次文本请求，候选需确认后采用。')}</p>
    <Input.TextArea aria-label={t('本次编写建议')} value={suggestion} maxLength={2000} disabled={pending}
      onChange={e => { setSuggestion(e.target.value); setRequest(crypto.randomUUID()) }} />
    {reason && <p>{t(reason)} <Button onClick={retry}>{t('重新检查')}</Button></p>}
    <Button loading={pending} disabled={disabled || reason !== ''} onClick={submit}>{t('授权智能编写')}</Button>
    {error && <p role="alert">{error}</p>}
  </details>
}

/** 同一位置复用按设计编写的覆盖提示，依据已变时仅可对照。 */
export function WritingCandidate({ task, plan, disabled, choose }: {
  task: TaskResultRead; plan: PlanRead; disabled: boolean; choose: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const [edit, setEdit] = useState<string>()
  const [kept, keep] = useState(false)
  const candidate: PositionPrompt | undefined = task.result?.writing
  if (!candidate) return <p>{t('智能编写')} · {task.metadata?.writing} · {task.error || task.status}</p>
  const text = edit ?? candidate.text
  const current = plan.position_prompts?.find(p => p.shot_id === candidate.shot_id && p.approach_id === candidate.approach_id &&
    p.position_id === candidate.position_id && p.purpose === candidate.purpose)
  const stale = task.metadata?.revision !== plan.revision
  const shot = plan.shots?.find(row => row.id === candidate.shot_id)
  const video = [...(plan.video_positions ?? []), ...(plan.alternatives ?? []).flatMap(alt => alt.positions)]
    .find(row => row.shot_id === candidate.shot_id && row.approach_id === candidate.approach_id &&
      row.position.position_id === candidate.position_id && row.position.purpose === candidate.purpose)
  const design = shot && video && !stale ? videoDraft(video, shot) : undefined
  const missing = design?.text && missingLine(text, design.text)
  return <fieldset style={{ minWidth: 0 }}>
    <legend>{t('智能编写')} · {candidate.position_id} · {task.task_id.slice(0, 8)}</legend>
    <p>{task.result?.text}</p>
    {current && <PromptComparison plan={plan} before={current.text} prompt={{ ...candidate, text }} reason={t('智能编写')} disabled={disabled || stale || kept} done={() => keep(true)} />}
    <Input.TextArea autoSize aria-label={t('智能编写候选')} value={text} onChange={e => setEdit(e.target.value)} />
    {design?.issue && <p role="alert">{t(design.issue)}</p>}
    {missing && <p role="alert">{t('请核对覆盖和先后顺序')} · {missing}</p>}
    {candidate.references?.map((ref, i) => <div key={i}>{i + 1} · {ref.participant_id} · {ref.purpose} · {ref.file_id}</div>)}
    {!stale && current && <Button disabled={disabled} onClick={() => keep(!kept)}>{t(kept ? '重新核对候选' : '保留原稿')}</Button>}
    {kept ? t('已结束核对') : stale ? t('方案已更新，请重新核对') :
      <Button disabled={disabled || !text.trim()} onClick={() => choose({ write_prompt: { ...candidate, text } })}>
        {t('采用编写候选')}
      </Button>}
  </fieldset>
}
