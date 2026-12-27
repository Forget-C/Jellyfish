import { promptInputId, type DesignFocus } from './designFocus'
import { PromptComparison } from './PromptComparison'
import { expandPrompt } from './expandPrompt'
import { videoDraft, missingLine } from './videoDraft'
import { Button, Input } from 'antd'
import { createContext, useContext, useState } from 'react'
import type { PlanRead, PositionPrompt, PositionPromptImage, TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { ShotChange, usePlanName } from './ShootingPlanName'

export const WritingContext = createContext<{
  draftKey: string | null
  writable: boolean
  plan?: PlanRead | null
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
  const { plan } = context
  const sequence = [draft]
  if (draft.purpose === 'segment' && plan) {
    const videos = [...(plan.video_positions ?? []), ...(plan.alternatives ?? []).flatMap(a => a.positions)]
      .filter(v => v.shot_id === draft.shot_id && v.approach_id === draft.approach_id)
      .sort((a, b) => a.start_seconds - b.start_seconds)
    const index = videos.findIndex(v => v.position.position_id === draft.position_id)
    for (let i = index + 1; index >= 0 && i < videos.length; i++) {
      if (videos[i - 1].end_seconds !== videos[i].start_seconds) break
      const saved = plan.position_prompts?.find(p => p.shot_id === draft.shot_id && p.approach_id === draft.approach_id &&
        p.purpose === 'segment' && p.position_id === videos[i].position.position_id)
      if (!saved) break
      const { shot_id, approach_id, position_id, purpose, text, references } = saved
      sequence.push({ shot_id, approach_id, position_id, purpose, text, references })
    }
  }
  const submit = async (review?: PositionPrompt[]) => {
    setPending(true)
    setError('')
    try {
      const promptReview = review?.map(item => {
        const { expanded } = expandPrompt(item.text, plan?.shot_designs?.[draft.shot_id] ?? [])
        if (expanded.includes('{{设计:')) throw new Error(t('请先修复失效的动态引用'))
        return { ...item, text: expanded }
      })
      const result = await start(draft.shot_id, review ? crypto.randomUUID() : request, false,
        review ? { storyboard: true, promptReview } : { storyboard: true, writing: draft, suggestion })
      if (result) {
        submitted(result.taskId)
        if (!review) setSuggestion('')
        setRequest(crypto.randomUUID())
      }
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }
  return <>
  <details>
    <summary>{t('智能编写')}</summary>
    <p>{t('仅发送本位置安排、相关设计、现稿、素材说明和本次建议。最多两次文本请求，候选需确认后采用。')}</p>
    <Input.TextArea aria-label={t('本次编写建议')} value={suggestion} maxLength={2000} disabled={pending}
      onChange={e => { setSuggestion(e.target.value); setRequest(crypto.randomUUID()) }} />
    {reason && <p>{t(reason)} <Button onClick={retry}>{t('重新检查')}</Button></p>}
    <Button loading={pending} disabled={disabled || reason !== ''} onClick={() => submit()}>{t('授权智能编写')}</Button>
  </details>
  <details>
    <summary>{t('独立审查正文')}</summary>
    <p>{t('只读核对当前展开正文、素材说明、相关设计、相邻要求和模型条件。最多两次文本请求，不改稿。')}</p>
    {reason && <p>{t(reason)} <Button onClick={retry}>{t('重新检查')}</Button></p>}
    <Button loading={pending} disabled={disabled || !draft.text.trim() || reason !== ''} onClick={() => submit([draft])}>
      {t('授权审查单份')}
    </Button>
    {sequence.length > 1 && <>
      <p>{t('连续审查包含当前稿及以下已保存片段')} · {sequence.slice(1).map(p => p.position_id).join('、')}</p>
      <Button loading={pending} disabled={disabled || !draft.text.trim() || reason !== ''} onClick={() => submit(sequence)}>
        {t('授权审查连续片段')} · {sequence.length}
      </Button>
    </>}
  </details>
  {error && <p role="alert">{error}</p>}
  </>
}

/** 同一位置复用按设计编写的覆盖提示，依据已变时仅可对照。 */
export function WritingCandidate({ task, plan, disabled, choose, locate }: {
  locate: (focus: DesignFocus) => void
  task: TaskResultRead; plan: PlanRead; disabled: boolean; choose: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const [edit, setEdit] = useState<string>()
  const [kept, keep] = useState(false)
  const context = useContext(WritingContext)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const correct = async (index: number, retry: boolean) => {
    setPending(true)
    setError('')
    try {
      const result = await context?.start(task.metadata?.target, crypto.randomUUID(), false, {
        storyboard: true, promptCorrection: { review_id: task.task_id, index, retry },
      })
      if (result) context?.submitted(result.taskId)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }
  if (task.metadata?.prompt_review) return <fieldset style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <legend>{t('正文审查回执')} · {task.task_id.slice(0, 8)}</legend>
    <p>{task.result?.text || task.error || task.status}</p>
    {task.metadata.revision !== plan.revision && <p>{t('方案已更新，请重新核对')}</p>}
    {error && <p role="alert">{error}</p>}
    {task.metadata.revision === plan.revision && <p>{t('仅修改所选问题的表达，不换素材。每轮含复查，最多三次文本请求。')}</p>}
    {task.result?.prompt_review?.map((item: { position: string; location: string; layer: string; category: string
      reference?: number; source?: PositionPromptImage; evidence: string; impact: string }, i: number) => {
        // 过期回执只能定位仍能唯一对应的已保存正文。
        const matches = plan.position_prompts?.filter(p => p.shot_id === task.metadata?.target && p.position_id === item.position)
        const prompt = matches?.length === 1 ? matches[0] : undefined
        return <p key={i}>{item.category} · {item.layer} · {item.position} · <strong>{item.location}</strong>
          {item.reference && <> · {t('正文素材')} {item.reference}</>}
          {item.source && <> · {[item.source.participant_id, item.source.span_id, item.source.purpose,
            item.source.source === 'shot' ? t('镜头') : t('场次'), item.source.file_id].filter(Boolean).join(' · ')}</>} · {item.evidence} · {item.impact}
          {prompt && <Button size="small" onClick={event => {
            event.currentTarget.focus()
            locate({ part: 'shot', target: prompt.shot_id, promptId: promptInputId(prompt.shot_id, prompt.approach_id, prompt.position_id, prompt.purpose) })
          }}>{t('定位制作位置')}</Button>}
          {context && task.metadata?.revision === plan.revision && ['正文', '引用'].includes(item.layer) &&
            ['技术错误', '设计冲突'].includes(item.category) && <>
              <Button disabled={disabled || pending || context.reason !== ''} onClick={() => correct(i, false)}>{t('授权修正一次')}</Button>
              <Button disabled={disabled || pending || context.reason !== ''} onClick={() => correct(i, true)}>{t('授权修正，有进展或新依据可再试一次')}</Button>
            </>}</p>
      })}
  </fieldset>
  const candidate: PositionPrompt | undefined = task.result?.writing
  if (!candidate) return <p>{t('智能编写')} · {task.metadata?.writing} · {task.result?.text || task.error || task.status}</p>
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
    {current && shot && <Button size="small" onClick={event => {
      event.currentTarget.focus()
      locate({ part: 'shot', target: shot.id, promptId: promptInputId(shot.id, candidate.approach_id, candidate.position_id, candidate.purpose) })
    }}>{t('定位制作位置')}</Button>}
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
