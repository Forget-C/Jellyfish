import { StoryboardFeedback } from './StoryboardFeedback'
import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { DraftRead, DraftScene, PlanDecision, SourceReference } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

type Question = SourceReference & { options: Record<string, string>; role?: string }

export function StoryboardAmbiguity({ chapterId, draft, scene, disabled, save }: {
  chapterId: string
  draft: DraftRead
  scene: DraftScene
  disabled: boolean
  save: (id: string, decision: PlanDecision) => void
}) {
  const t = useUiText()
  const [opened, setOpened] = useState<string>()
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const questions: Record<string, Question> = draft.adopted_understanding?.questions ?? {}
  const items = Object.entries(questions).filter(([, ref]) => ref.start < scene.span.end && ref.end > scene.span.start)
  const adaptations = Object.entries(draft.contexts?.[scene.id]?.decisions ?? {}).filter(([key, choice]) =>
    choice.adapted && !questions[key])
  if ((!items.length && !adaptations.length) || scene.selected === false) return null
  const text = Array.from(draft.raw_text)
  return <section tabIndex={-1} id={'ambiguity-' + scene.id}>
    <h4>{t('本场指代')}</h4>
    {adaptations.map(([key, choice]) => {
      const [start, end] = key.split('-').map(Number)
      return <div key={key}><strong>「{text.slice(start, end).join('')}」</strong>
        <p>{t('本方案改编为{{text}}', { text: choice.adaptation })}</p>
        <StoryboardFeedback chapterId={chapterId} draft={draft} disabled={disabled} decision={choice}
          question={{ start, end, excerpt: text.slice(start, end).join(''), options: {} }} />
      </div>
    })}
    {items.map(([id, ref]) => {
      const decision = draft.contexts?.[scene.id]?.decisions?.[id]
      const input = inputs[id] ?? ''
      return <div key={id}>
        <strong>{ref.role}「{ref.excerpt}」</strong>
        {decision && <p>{decision.target ? t('本方案指向{{name}}', { name: ref.options[decision.target] })
          : decision.blank ? t('本方案保留留白') : t('本方案改编为{{text}}', { text: decision.adaptation })}</p>}
        <Button type="link" aria-expanded={opened === id} onClick={() => setOpened(opened === id ? undefined : id)}>
          {opened === id ? t('收起原文与证据') : t('查看原文与证据')}
        </Button>
        {opened === id && <div>
          {[ref, ...(ref.evidence ?? [])].map((item, index) => <p key={index}>
            {index ? t('证据') : t('原文')} · {item.start + 1}–{item.end}{' '}
            {text.slice(Math.max(0, item.start - 24), item.start).join('')}
            <mark>{item.excerpt}</mark>{text.slice(item.end, item.end + 24).join('')}
          </p>)}
          {ref.reason && <p>{ref.reason}</p>}
        </div>}
        {decision && <StoryboardFeedback chapterId={chapterId} draft={draft} question={ref} decision={decision} disabled={disabled} />}
        {!decision && <>
          <Space wrap>
            {Object.entries(ref.options).map(([target, name]) => <Button disabled={disabled} key={target}
              onClick={() => save(id, { target })}>{t('仅本方案选用{{name}}', { name })}</Button>)}
            <Button disabled={disabled} onClick={() => save(id, { blank: true })}>{t('本方案保留留白')}</Button>
          </Space>
          <p>{t('改编将改变「{{title}}」的分镜依据，不修改章节或其他方案。', { title: scene.title })}</p>
          <Space wrap>
            <Input aria-label={t('改编说明')} placeholder={t('改编说明')} maxLength={1000} disabled={disabled}
              value={input} onChange={event => setInputs({ ...inputs, [id]: event.target.value })} />
            <Button disabled={disabled || !input.trim()} onClick={() => save(id, { adapted: true, adaptation: input.trim() })}>
              {t('确认本场改编')}
            </Button>
          </Space>
        </>}
      </div>
    })}
  </section>
}
