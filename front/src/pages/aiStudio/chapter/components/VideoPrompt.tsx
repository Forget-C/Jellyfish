import { PromptPreview } from './PromptPreview'
import { PromptActions } from './PromptActions'
import { videoImageLabels } from './VideoImages'
import { usePromptImages } from './PromptImages'
import { useState } from 'react'
import type { PlanRead, PlanShot, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { videoDraft, missingLine } from './videoDraft'
import type { ShotChange } from './ShootingPlanName'

export function VideoPrompt({ row, shot, plan, busy, save, model }: {
  row: VideoPosition; shot: PlanShot; plan: PlanRead; busy: boolean; model?: string | null
  save: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const [edit, setEdit] = useState<string>()
  const { shot_id, approach_id, position: { position_id, purpose } } = row
  const saved = plan.position_prompts?.find(p => p.shot_id === shot_id && p.approach_id === approach_id
    && p.position_id === position_id && p.purpose === purpose)
  const images = usePromptImages(shot, saved?.references, row)
  if (purpose !== 'segment' && purpose !== 'video') return null
  const draft = videoDraft(row, shot)
  const problem = model !== row.model_id ? '模型已变更，请重新核对' : draft.issue
  const text = edit ?? saved?.text ?? draft.text ?? ''
  const missing = draft.text && missingLine(text, draft.text)
  return <div style={{ overflowWrap: 'anywhere' }}>
    <p>{row.start_seconds}–{row.end_seconds} {t('秒')} · {t('视频提示词')} · {t(edit !== undefined || images.changed ? '尚未保存' : saved ? '已保存' : '按设计编写')}
      {' · '}{t('提示词限制未知')}{problem && <strong> · {t(problem)}</strong>}</p>
    {row.image_inputs?.map((input, i) => <div key={i}>
      {t('视频图片输入')} {i + 1} · {t(videoImageLabels[input.role])} · {input.treatment} · {input.file_id}
      {' · '}{input.sources.map(source => [source.participant_id, source.span_id].filter(Boolean).join('/')).join('、')}
    </div>)}
    {(!problem || saved) && <>
      <PromptPreview row={row} designs={plan.shot_designs?.[shot_id] ?? []} text={text} setEdit={setEdit}
        busy={busy || !!problem} label="视频提示词正文" />
      <fieldset disabled={busy || !!problem} style={{ border: 0, padding: 0, minWidth: 0 }}>{images.picker}</fieldset>
      {missing && <p role="alert">{t('请核对覆盖和先后顺序')} · {missing}</p>}
      {edit !== undefined && <p>{t('直接编辑可能偏离设计。若要改变拍法，请先调整设计。')}
        <a href={'#plan-shot-' + shot_id}>{t('返回本镜设计')}</a></p>}
      <PromptActions revision={plan.revision} saved={saved} draft={draft.text} blocked={!!problem}
        prompt={{ shot_id, approach_id, position_id, purpose, text, references: images.references }}
        editing={edit !== undefined} busy={busy} images={images} save={save} reset={() => setEdit(undefined)} />
      {saved && <details><summary>{t('视频编写依据')}</summary>
        <p>{saved.basis.shot.technique} · {saved.basis.position.start_seconds}–{saved.basis.position.end_seconds} {t('秒')}
          {' · '}{saved.basis.position.position.start} → {saved.basis.position.position.end}
          {' · '}{saved.basis.position.segment?.action} · {saved.basis.position.segment?.sound}</p>
      </details>}
    </>}
  </div>
}
