import { Button, Input } from 'antd'
import { useContext, useEffect, useRef, useState } from 'react'
import { FilmService, type PlanRead, type PositionPrompt } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { WritingContext } from './PromptWriting'
import type { ShotChange } from './ShootingPlanName'
import { stillDraft } from './stillDraft'
import { missingLine, videoDraft } from './videoDraft'

function positions(plan: PlanRead) {
  const rows = [...(plan.still_positions ?? []), ...(plan.video_positions ?? []),
    ...(plan.alternatives ?? []).flatMap(item => item.positions)]
  return rows.flatMap(row => {
    const { shot_id, approach_id, position: { purpose, position_id } } = row
    const shot = plan.shots?.find(item => item.id === shot_id)
    if (!shot || !(purpose === 'image' || purpose === 'start_frame' || purpose === 'end_frame' ||
      purpose === 'key_frame' || purpose === 'video' || purpose === 'segment')) return []
    const saved = plan.position_prompts?.find(p => p.shot_id === shot_id && p.approach_id === approach_id &&
      p.purpose === purpose && p.position_id === position_id)
    const video = 'model_id' in row
    const design: { text?: string; issue?: string } = video ? videoDraft(row, shot) : stillDraft(plan, row)
    const text = design.text
    const prompt: PositionPrompt = { shot_id, approach_id, purpose, position_id,
      text: saved?.text ?? text ?? '', references: saved?.references }
    const label = [shot.intent, row.position.intent, video && row.start_seconds + '–' + row.end_seconds + 's', position_id]
      .filter(Boolean).join(' · ')
    return [{ key: JSON.stringify([shot_id, approach_id, purpose, position_id]), prompt, design, label }]
  })
}

type Row = ReturnType<typeof positions>[number]
type Outcome = { saved?: boolean; retry?: boolean; error?: string; candidate?: PositionPrompt; requests?: number }

/** 每个智能位置单独受理，按任务回执列出结果，规则位置只在本地处理。 */
export function BatchWriting({ plan, save, disabled }: {
  plan: PlanRead; save: (change: ShotChange) => Promise<boolean>; disabled: boolean
}) {
  const t = useUiText()
  const context = useContext(WritingContext)
  const [methods, select] = useState<Record<string, string>>({})
  const [results, update] = useState<Record<string, Outcome>>({})
  const [pending, setPending] = useState(false)
  const [revision, setRevision] = useState<number>()
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const stale = revision !== undefined && plan.revision !== revision
  const rows = positions(plan)
  if (!context || !rows.length) return null
  const { start, submitted } = context
  const selected = rows.filter(row => methods[row.key])
  const count = selected.filter(row => methods[row.key] === 'smart').length
  async function run({ key, prompt, design }: Row): Promise<Outcome> {
    if (methods[key] === 'design') return design.text ? { candidate: { ...prompt, text: design.text }, requests: 0 }
      : { error: design.issue, requests: 0 }
    try {
      const result = await start(prompt.shot_id, crypto.randomUUID(), false, { storyboard: true, writing: prompt })
      if (!result) return { error: '未受理' }
      submitted(result.taskId)
      while (active.current) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: result.taskId })
        if (!data) return { error: '读取任务失败' }
        if (data.status !== 'queued' && data.status !== 'running') {
          const candidate = data.result?.writing
          // plan 是全方案累计值。这里只加本任务的阶段明细。
          const requests = data.usage && Object.values(data.usage.stages).reduce((n, stage) => n + (stage.requests ?? 0), 0)
          return { candidate, error: data.error || (candidate ? undefined : data.status),
            retry: data.status === 'failed', requests: requests ?? undefined }
        }
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      return {}
    } catch (error) {
      return { error: apiErrorMessage(error) }
    }
  }
  async function submit(items: Row[]) {
    setRevision(plan.revision)
    setPending(true)
    await Promise.all(items.map(async row => {
      const result = await run(row)
      const previous = results[row.key]
      if (previous) result.requests = previous.requests === undefined || result.requests === undefined
        ? undefined : previous.requests + result.requests
      update(prev => ({ ...prev, [row.key]: result }))
    }))
    setPending(false)
  }
  return <details>
    <summary>{t('批量编写')}</summary>
    <fieldset disabled={disabled || pending} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <legend>{t('选择编写位置')}</legend>
      <p>{t('只使用已保存的正文和引用，未保存正文的位置使用设计草稿。智能编写每份最多两次文本请求。')}</p>
      {stale && <p role="alert">{t('方案已更新，请重新核对')}</p>}
      {rows.map(row => {
        const { key, label, design, prompt } = row
        const result = results[key]
        const candidate = result?.candidate
        const missing = candidate && design.text && ['video', 'segment'].includes(prompt.purpose) && missingLine(candidate.text, design.text)
        return <div key={key}>
          {label}
          <label>{t('编写方式')}<select disabled={revision !== undefined} value={methods[key] ?? ''}
            onChange={e => select({ ...methods, [key]: e.target.value })}>
            <option value="">{t('不参与')}</option>
            <option value="design">{t('按设计编写')}</option>
            <option value="smart">{t('智能编写')}</option>
          </select></label>
          {result && <p>{t('本批文本请求')} · {result.requests ?? t('未知')}</p>}
          {result?.saved ? <p>{t('已保存')}</p> : candidate && <>
            <p>{t('候选待确认')}</p>
            <Input.TextArea aria-label={t('批量编写候选')} autoSize value={candidate.text} disabled={disabled || pending || stale}
              onChange={e => update({ ...results, [key]: { ...result, candidate: { ...candidate, text: e.target.value } } })} />
            {missing && <p role="alert">{t('请核对覆盖和先后顺序')} · {missing}</p>}
            {candidate.references?.map((ref, i) => <div key={i}>{i + 1} · {ref.participant_id} · {ref.purpose} · {ref.file_id}</div>)}
            <Button disabled={disabled || pending || stale || !candidate.text.trim()} onClick={async () => {
              if (!await save({ write_prompt: candidate })) return
              setRevision(plan.revision + 1)
              update(prev => ({ ...prev, [key]: { ...result, saved: true } }))
            }}>{t('保存本份正文')}</Button>
          </>}
          {result?.error && <p role="alert">{t(result.error)}</p>}
          {result?.retry && <Button disabled={disabled || pending || stale || context.reason !== ''} onClick={() => submit([row])}>
            {t('仅重试此位置')}
          </Button>}
        </div>
      })}
      {!!count && context.reason && <p>{t(context.reason)} <Button onClick={context.retry}>{t('重新检查')}</Button></p>}
      {revision === undefined
        ? <Button disabled={disabled || !selected.length || (!!count && context.reason !== '')} onClick={() => submit(selected)}>
          {t('确认批量编写')} · {t('智能编写')} {count}
        </Button>
        : <Button disabled={disabled || pending} loading={pending} onClick={() => {
          select({})
          update({})
          setRevision(undefined)
        }}>{t('清空本批候选并重新选择')}</Button>}
    </fieldset>
  </details>
}
