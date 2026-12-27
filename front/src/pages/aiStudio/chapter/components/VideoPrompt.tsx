import { usePlanDraft } from './planDraft'
import { WritingContext } from './PromptWriting'
import { Button } from 'antd'
import { PromptPreview } from './PromptPreview'
import { PromptActions } from './PromptActions'
import { videoImageLabels } from './VideoImages'
import { usePromptImages } from './PromptImages'
import { useContext, useRef, useState } from 'react'
import type { PlanRead, PlanShot, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { bridgeCondition, videoDraft } from './videoDraft'
import type { ShotChange } from './ShootingPlanName'

export function VideoPrompt({ row, previous, shot, plan, busy, save, model }: {
  row: VideoPosition; previous?: VideoPosition; shot: PlanShot; plan: PlanRead; busy: boolean; model?: string | null
  save: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const context = useContext(WritingContext)
  const { shot_id, approach_id, position: { position_id, purpose } } = row
  const key = context?.draftKey
  const { restored, failed, persist } = usePlanDraft<{ revision: number; text: string }>(
    key ? key + 'prompt:' + JSON.stringify([shot_id, approach_id, position_id, purpose]) : null,
    value => Number.isInteger(value?.revision) && typeof value.text === 'string')
  const [pending, setPending] = useState(restored)
  const [edit, changeText] = useState<string>()
  const [saving, setSaving] = useState(false)
  const generation = useRef(0)
  const current = generation.current
  const setEdit = (value: string) => {
    generation.current++
    changeText(value)
    persist({ revision: plan.revision, text: value })
  }
  const submit = async (change: ShotChange) => {
    setSaving(true)
    try { return await save(change) }
    finally { setSaving(false) }
  }
  const saved = plan.position_prompts?.find(p => p.shot_id === shot_id && p.approach_id === approach_id
    && p.position_id === position_id && p.purpose === purpose)
  const images = usePromptImages(shot, saved?.references, row)
  if (purpose !== 'segment' && purpose !== 'video') return null
  const draft = videoDraft(row, shot)
  const problem = model !== row.model_id ? '模型已变更，请重新核对' : draft.issue
  const text = edit ?? saved?.text ?? draft.text ?? ''
  const condition = bridgeCondition(plan, previous)?.label
  return <div style={{ overflowWrap: 'anywhere' }}>
    <p>{row.start_seconds}–{row.end_seconds} {t('秒')} · {t('视频提示词')} · {t(edit !== undefined || images.changed ? '尚未保存' : saved ? '已保存' : '按设计编写')}
      {' · '}{t('提示词限制未知')}{problem && <strong> · {t(problem)}</strong>}
      {condition && <>
        <br />{!problem && <>{t('可编写')} · </>}{previous?.position.handoff} · {t(condition)} · {t('方案内暂不可提交制作')}
      </>}
    </p>
    {row.image_inputs?.map((input, i) => <div key={i}>
      {t('视频图片输入')} {i + 1} · {t(videoImageLabels[input.role])} · {input.treatment} · {input.file_id}
      {' · '}{input.sources.map(source => [source.participant_id, source.span_id].filter(Boolean).join('/')).join('、')}
    </div>)}
    {failed && context?.writable && <p role="alert">{t('视频正文暂存失败，请先保存或复制输入')}</p>}
    {pending && context?.writable && <div>
      <p>{t('视频正文输入待核对')} · {t('方案修订')} {pending.revision}</p>
      <p style={{ whiteSpace: 'pre-wrap' }}>{pending.text}</p>
      {pending.revision !== plan.revision && <p>{t('方案已更新，请重新核对')}</p>}
      <Button disabled={busy || !!problem} onClick={() => { setEdit(pending.text); setPending(undefined) }}>
        {t('恢复视频正文输入')}</Button>
      <Button disabled={busy} onClick={() => { persist(); setPending(undefined) }}>{t('放弃视频正文暂存')}</Button>
    </div>}
    {(!problem || saved) && <>
      <PromptPreview row={row} designs={plan.shot_designs?.[shot_id] ?? []} text={text} setEdit={setEdit}
        busy={(busy && !saving) || !!problem || !!pending} draft={draft.text} label={t('视频提示词正文')} />
      <fieldset disabled={busy || !!problem || !!pending} style={{ border: 0, padding: 0, minWidth: 0 }}>{images.picker}</fieldset>
      {edit !== undefined && <p>{t('直接编辑可能偏离设计。若要改变拍法，请先调整设计。')}
        <a href={'#plan-shot-' + shot_id}>{t('返回本镜设计')}</a></p>}
      <PromptActions plan={plan} edit={setEdit} saved={saved} draft={draft.text} blocked={!!problem}
        prompt={{ shot_id, approach_id, position_id, purpose, text, references: images.references }}
        editing={edit !== undefined} busy={busy || !!pending} images={images} save={submit}
        reset={() => { if (current === generation.current) { persist(); changeText(undefined) } }} />
      {saved && <details><summary>{t('视频编写依据')}</summary>
        <p>{saved.basis.shot.technique} · {saved.basis.position.start_seconds}–{saved.basis.position.end_seconds} {t('秒')}
          {' · '}{saved.basis.position.position.start} → {saved.basis.position.position.end}
          {' · '}{saved.basis.position.segment?.action} · {saved.basis.position.segment?.sound}</p>
        {saved.basis.designs.map((item: NonNullable<PlanRead['shot_designs']>[string][number]) =>
          <div key={item.source}>{item.source} · {item.content.text} · {item.note}</div>)}
      </details>}
    </>}
  </div>
}
