import { Button } from 'antd'
import { useContext, useEffect, useRef, useState } from 'react'
import { FilmService, type PlanRead, type PositionPrompt } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { WritingContext } from './PromptWriting'
import type { ShotChange } from './ShootingPlanName'
import { stillDraft } from './stillDraft'
import { promptKey } from './PromptComparison'
import { PromptPreview } from './PromptPreview'
import { videoDraft } from './videoDraft'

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
    const prompt: PositionPrompt = { shot_id, approach_id, purpose, position_id,
      text: saved?.text ?? design.text ?? '', references: saved?.references }
    const label = [shot.intent, row.position.intent, video && row.start_seconds + '–' + row.end_seconds + 's', position_id]
      .filter(Boolean).join(' · ')
    // 与单份编写核对相同的局部输入。片段不依赖整镜对白和其他片段的声音。
    const designs = (plan.shot_designs?.[shot_id] ?? []).filter(item =>
      item.status !== 'elsewhere' && item.status !== 'production' && (video || ['camera', 'art', 'objects'].includes(item.part)))
    const players = prompt.references?.map(ref => {
      const player = shot.staging?.players?.find(item => item.participant_id === ref.participant_id)
      const span = player?.spans?.find(item => item.id === ref.span_id)
      return [player?.alias, player?.position, player?.gaze, player?.holding, span ?? player?.reference]
    })
    const inputs = [saved !== undefined, prompt, row, design, shot.technique, players,
      purpose !== 'segment' && shot.intent, purpose === 'video' && [shot.picture, shot.sound]]
    const model = video ? [row.model_id, row.mode, row.ratio, row.resolution, row.seconds + 's',
      ...row.image_inputs?.map(image => image.file_id) ?? []] : [row.file_id]
    const details = [design.text ?? design.issue, ...model,
      ...designs.map(item => item.status === 'exception' ? item.note : item.content.text),
      ...(prompt.references ?? []).map(ref => [ref.participant_id, ref.purpose, ref.file_id].join(' · '))]
      .filter(Boolean).join('\n')
    return [{ key: promptKey(prompt), prompt, design, label, position: row, details, inputs, designs }]
  })
}

type Row = ReturnType<typeof positions>[number]
type Outcome = { origin?: Row; rejected?: boolean; saved?: boolean; retry?: boolean; error?: string; candidate?: PositionPrompt; requests?: number }

/** 每个智能位置单独受理，按任务回执列出结果，规则位置只在本地处理。 */
export function BatchWriting({ plan, save, disabled }: {
  plan: PlanRead; save: (change: ShotChange) => Promise<boolean>; disabled: boolean
}) {
  const t = useUiText()
  const context = useContext(WritingContext)
  const [methods, select] = useState<Record<string, string>>({})
  const [results, update] = useState<Record<string, Outcome>>({})
  const [pending, setPending] = useState(false)
  const [operation, setOperation] = useState(() => crypto.randomUUID())
  const [started, setStarted] = useState(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const rows = positions(plan)
  if (!context || !rows.length) return null
  const { start, submitted } = context
  const selected = rows.filter(row => methods[row.key])
  const count = selected.filter(row => methods[row.key] === 'smart').length
  async function run({ key, prompt, design }: Row): Promise<Outcome> {
    if (methods[key] === 'design') return design.text ? { candidate: { ...prompt, text: design.text }, requests: 0 }
      : { error: design.issue, requests: 0 }
    try {
      const result = await start(prompt.shot_id, crypto.randomUUID(), false, { storyboard: true, storyboardOperationId: operation, writing: prompt })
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
    setStarted(true)
    setPending(true)
    await Promise.all(items.map(async row => {
      const result = await run(row)
      const previous = results[row.key]
      if (previous) result.requests = previous.requests === undefined || result.requests === undefined
        ? undefined : previous.requests + result.requests
      update(prev => ({ ...prev, [row.key]: { ...result, origin: row } }))
    }))
    setPending(false)
  }
  return <details>
    <summary>{t('批量编写')}</summary>
    <fieldset disabled={disabled || pending} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <legend>{t('选择编写位置')}</legend>
      <p>{t('只使用已保存的正文和引用，未保存正文的位置使用设计草稿。智能编写每份最多两次文本请求。')}</p>
      {rows.map(row => {
        const { key, label, design, prompt, position } = row
        const result = results[key]
        const candidate = result?.candidate
        const origin = result?.origin
        const stale = !!origin && (JSON.stringify(origin.inputs) !== JSON.stringify(row.inputs) ||
          (methods[key] === 'smart' && JSON.stringify(origin.designs) !== JSON.stringify(row.designs)))
        return <div key={key}>
          {t('model_id' in position ? '视频' : '图片')} · {label}
          <label>{t('编写方式')}<select disabled={started} value={methods[key] ?? ''}
            onChange={e => select({ ...methods, [key]: e.target.value })}>
            <option value="">{t('不参与')}</option>
            <option value="design">{t('按设计编写')}</option>
            <option value="smart">{t('智能编写')}</option>
          </select></label>
          {result && <p>{t('本批文本请求')} · {result.requests ?? t('未知')}</p>}
          {result?.rejected ? <p>{t('已拒绝')}</p> : result?.saved ? <p>{t('已保存')}</p> : candidate && <>
            {origin && <div style={{ whiteSpace: 'pre-wrap' }}>
              <strong>{t('发起依据')}</strong> · {origin.prompt.text}{'\n'}{origin.details}
              <p><strong>{t('当前正文')}</strong> · {prompt.text}{stale && '\n' + row.details}</p>
            </div>}
            {stale && <p role="alert">{t('依据已变，请重新决定')}</p>}
            <p>{t('候选待确认')}</p>
            <PromptPreview row={position} designs={plan.shot_designs?.[prompt.shot_id] ?? []} text={candidate.text}
              busy={disabled || pending || stale} draft={design.text} label={t('批量编写候选')}
              setEdit={text => update({ ...results, [key]: { ...result, candidate: { ...candidate, text } } })} />
            {candidate.references?.map((ref, i) => <div key={i}>{i + 1} · {ref.participant_id} · {ref.purpose} · {ref.file_id}</div>)}
            <Button disabled={disabled || pending || stale || !candidate.text.trim()} onClick={async () => {
              if (!await save({ write_prompt: candidate })) return
              update(prev => ({ ...prev, [key]: { ...result, saved: true } }))
            }}>{t('保存本份正文')}</Button>
            <Button disabled={disabled || pending} onClick={() =>
              update(prev => ({ ...prev, [key]: { ...result, rejected: true } }))}>{t('拒绝本份候选')}</Button>
          </>}
          {result?.error && <p role="alert">{t(result.error)}</p>}
          {result?.retry && <Button disabled={disabled || pending || stale || context.reason !== ''} onClick={() => submit([row])}>
            {t('仅重试此位置')}
          </Button>}
        </div>
      })}
      {!!count && context.reason && <p>{t(context.reason)} <Button onClick={context.retry}>{t('重新检查')}</Button></p>}
      {!started
        ? <Button disabled={disabled || !selected.length || (!!count && context.reason !== '')} onClick={() => submit(selected)}>
          {t('确认批量编写')} · {t('智能编写')} {count}
        </Button>
        : <Button disabled={disabled || pending} loading={pending} onClick={() => {
          select({})
          update({})
          setStarted(false)
          setOperation(crypto.randomUUID())
        }}>{t('清空本批候选并重新选择')}</Button>}
    </fieldset>
  </details>
}
