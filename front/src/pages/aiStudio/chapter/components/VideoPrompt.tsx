import { videoImageLabels } from './VideoImages'
import { usePromptImages } from './PromptImages'
import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PlanShot, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { draftDesignPrompt } from '../../designPrompt'
import type { ShotChange } from './ShootingPlanName'

/** 拆分时复制的整镜意图可能包含下一段动作，只取本段明确安排。 */
function videoDraft(row: VideoPosition, shot: PlanShot): { text?: string; issue?: string } {
  const segment = row.position.purpose === 'segment'
  const { action, dialogue, pause, sound, count } = row.segment ?? {}
  if (segment && !action?.trim()) return { issue: '请补充本段动作与运镜' }
  if (segment && shot.sound && !sound?.trim()) return { issue: '请核对本段声音起止或注明无声' }
  const use = Number((row.end_seconds - row.start_seconds).toPrecision(12))
  const intent = segment
    ? `镜内 ${row.start_seconds}–${row.end_seconds} 秒，仅执行本段安排` : row.position.intent
  const draft = draftDesignPrompt({ ...row.position, intent, use_seconds: use }, 'video', row.seconds, {
    camera: shot.technique, action: typeof count === 'number' ? `${action ?? ''}（承担次数 ${count}）` : action,
    dialogue, pause, sound: segment ? sound : sound || shot.sound,
  })
  if ('issue' in draft) return draft
  const hold = row.seconds > use ? '\n余量仅保持使用终点状态，不增加事件或提前进入下一段。' : ''
  return { text: draft.text + hold }
}

/** 校对明确的顺序和覆盖。改写后允许人工判断，不把字面匹配当作语义审查。 */
function missingLine(text: string, draft: string) {
  let index = 0
  for (const line of draft.split('\n')) {
    const value = line.replace(/^[^：]+：/u, '')
    const found = text.indexOf(value, index)
    if (found < 0) return line
    index = found + value.length
  }
}

export function VideoPrompt({ row, previous, shot, plan, busy, save, model }: {
  row: VideoPosition; previous?: VideoPosition; shot: PlanShot; plan: PlanRead; busy: boolean; model?: string | null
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
  // 承接要求记在前段。仅展示当前解析结果，不能据此添加后段输入或改写已存正文。
  const bridge = previous?.segment?.bridge
  const source = bridge && 'still_id' in bridge && plan.still_positions?.find(item =>
    item.shot_id === shot_id && item.position.position_id === bridge.still_id)
  const condition = bridge && ('still_id' in bridge
    ? !source ? '请核对图片来源' : source.file_id ? '动态承接图片已绑定，请核对首帧输入' : '动态承接等待图片'
    : 'position_id' in bridge ? '等待前段输出的文件末帧'
    : 'file_id' in bridge ? '固定承接图片已指定，请核对首帧输入' : '等待人工选帧')
  const missing = draft.text && missingLine(text, draft.text)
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
    {(!problem || saved) && <>
      <Input.TextArea aria-label={t('视频提示词正文')} autoSize value={text} disabled={busy || !!problem}
        onChange={event => setEdit(event.target.value)} />
      <fieldset disabled={busy || !!problem} style={{ border: 0, padding: 0, minWidth: 0 }}>{images.picker}</fieldset>
      {missing && <p role="alert">{t('请核对覆盖和先后顺序')} · {missing}</p>}
      {edit !== undefined && <p>{t('直接编辑可能偏离设计。若要改变拍法，请先调整设计。')}</p>}
      <Space wrap>
        <Button disabled={busy || !!problem || !text.trim() || images.invalid || (!images.changed && text === saved?.text)} onClick={async () => {
          if (await save({ write_prompt: { shot_id, approach_id, position_id, purpose, text, references: images.references } })) {
            setEdit(undefined)
            images.reset()
          }
        }}>{t('保存视频正文')}</Button>
        {(edit !== undefined || images.changed) && <Button disabled={busy} onClick={() => { setEdit(undefined); images.reset() }}>{t('取消编辑')}</Button>}
      </Space>
      {saved && <details><summary>{t('视频编写依据')}</summary>
        <p>{saved.basis.shot.technique} · {saved.basis.position.start_seconds}–{saved.basis.position.end_seconds} {t('秒')}
          {' · '}{saved.basis.position.position.start} → {saved.basis.position.position.end}
          {' · '}{saved.basis.position.segment?.action} · {saved.basis.position.segment?.sound}</p>
      </details>}
    </>}
  </div>
}
