import { Button } from 'antd'
import { createContext, useContext, useId, useLayoutEffect, useState, type ReactNode } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import type { PlanRead, PositionPrompt } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Choice = { id: string; key: string; prompt: PositionPrompt; done: () => void }
const Batch = createContext<{
  choices: Choice[]
  set: React.Dispatch<React.SetStateAction<Choice[]>>
} | null>(null)

export function promptKey(prompt: PositionPrompt) {
  return JSON.stringify([prompt.shot_id, prompt.approach_id, prompt.position_id, prompt.purpose])
}

export function useSelectedPrompts() {
  return new Set(useContext(Batch)?.choices.map(choice => choice.key))
}

/** 每个制作位置只能选一份全文。逐份保存，任一回执失败即停止。 */
export function PromptBatch({ children, disabled, save }: {
  children: ReactNode; disabled: boolean
  save: (prompt: PositionPrompt, offset: number) => Promise<boolean>
}) {
  const t = useUiText()
  const [choices, set] = useState<Choice[]>([])
  const [status, report] = useState('')
  async function submit() {
    report('')
    for (const [index, item] of choices.entries()) {
      if (!await save(item.prompt, index)) {
        report(t('已采用 {{count}} 份，其余请重新核对', { count: index }))
        return
      }
      item.done()
    }
    report(t('已采用 {{count}} 份', { count: choices.length }))
  }
  return <Batch.Provider value={{ choices, set }}>
    {children}
    {choices.length > 0 ? <Button disabled={disabled} onClick={submit}>
      {t('确认采用所选 {{count}} 份', { count: choices.length })}
    </Button> : status && <p role="status">{status}</p>}
  </Batch.Provider>
}

export function PromptComparison({ plan, prompt, before, reason, disabled, done }: {
  plan: PlanRead; prompt: PositionPrompt; before: string; reason: string; disabled: boolean; done: () => void
}) {
  const t = useUiText()
  const id = useId()
  const batch = useContext(Batch)
  const set = batch?.set
  const key = promptKey(prompt)
  const snapshot = JSON.stringify([plan.revision, prompt, disabled])
  const selected = batch?.choices.some(choice => choice.id === id)
  // 改稿、切换修订或离开位置后，旧选择不再有效。
  useLayoutEffect(() => () => set?.(rows => rows.some(row => row.id === id)
    ? rows.filter(row => row.id !== id) : rows), [set, id, snapshot])
  const shot = plan.shots?.find(row => row.id === prompt.shot_id)
  const position = [...(plan.still_positions ?? []), ...(plan.video_positions ?? []),
    ...(plan.alternatives ?? []).flatMap(alt => alt.positions)].find(row =>
    row.shot_id === prompt.shot_id && row.approach_id === prompt.approach_id &&
    row.position.position_id === prompt.position_id && row.position.purpose === prompt.purpose)?.position
  return <fieldset style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <legend>{t('正文全文核对')}</legend>
    {t('修改原因')} · {reason} · {prompt.position_id}
    <p>{t('适用设计')} · {[shot?.intent, shot?.technique, position?.intent, position?.start, position?.end].filter(Boolean).join(' · ')}</p>
    <TextComparison compact title={t('新旧全文')} beforeLabel={t('修改前全文')} afterLabel={t('候选全文')}
      state={{ before, after: prompt.text }} />
    {t('当前选择')} · {t(selected ? '采用候选全文' : '保留原稿')}
    {set && <label><input type="checkbox" checked={selected} disabled={disabled || !prompt.text.trim()}
      onChange={event => {
        const checked = event.target.checked
        set(rows => {
          const rest = rows.filter(row => row.key !== key)
          return checked ? [...rest, { key, id, prompt, done }] : rest
        })
      }} />{t('选择整份采用')}</label>}
  </fieldset>
}
