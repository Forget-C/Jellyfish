import { useLayoutEffect, useRef, useState } from 'react'
import { readConfirmationDraft, writeConfirmationDraft, type ConfirmationFeedbackSubmission } from './assistantConfirmationDraft'

type ChoiceWithFeedback = { feedback?: string | null }
type ConfirmationCard<Group> = [cardId: string, groups: Group[]]

export type ReadyConfirmationBatch<Choice> = {
  submissionId: string
  choices: Record<string, Choice>
  reopen: () => void
  complete: () => void
}

/** Keep the displayed scope and the submitted choices stable across editor refreshes. */
export function useConfirmationBatch<Choice extends ChoiceWithFeedback, Group>({
  storageKey, visible, pendingGroups, groupId, reviewCards, onReady,
}: {
  storageKey?: string
  visible: boolean
  pendingGroups: Group[]
  groupId: (group: Group) => string
  reviewCards: (groups: Group[]) => ConfirmationCard<Group>[]
  onReady: (batch: ReadyConfirmationBatch<Choice>) => void
}) {
  const key = storageKey && storageKey + ':forward'
  const [draft, setDraft] = useState(() => {
    const saved = readConfirmationDraft<Choice>(key)
    // 勾选完成仅是本机状态。重新打开须再次确认最后一项，已提交批次另查回执。
    return saved.summary ? { ...saved, summary: false } : saved
  })
  const presented = useRef(false)
  const { choices, reviewed, scope, summary, submissionId } = draft
  const groups = scope ? pendingGroups.filter(group => scope.includes(groupId(group))) : pendingGroups
  const cards = reviewCards(groups)
  const reviewedCard = ([id, items]: ConfirmationCard<Group>) =>
    reviewed.includes(id) && items.every(group => !!choices[groupId(group)])
  const unreviewed = cards.findIndex(item => !reviewedCard(item))
  const index = summary ? -1 : unreviewed < 0 ? cards.length - 1 : unreviewed
  const card = index < 0 ? undefined : cards[index]
  const feedback = card && draft.feedback?.cardId === card[0] ? draft.feedback : undefined

  useLayoutEffect(() => {
    if (!visible || summary || !pendingGroups.length) return
    if (!scope) setDraft(previous => ({ ...previous, scope: pendingGroups.map(groupId) }))
    else if (!groups.length) setDraft({ choices: {}, reviewed: [], scope: pendingGroups.map(groupId) })
  }, [visible, summary, scope, pendingGroups, groupId, groups.length])
  useLayoutEffect(() => {
    if (key) writeConfirmationDraft(key, draft)
  }, [key, draft])
  useLayoutEffect(() => {
    if (!visible || !summary || !submissionId || presented.current || !Object.keys(choices).length) return
    presented.current = true
    onReady({
      submissionId,
      choices,
      reopen: () => {
        presented.current = false
        setDraft({ ...draft, choices: {}, reviewed: [], summary: false, submissionId: undefined })
      },
      complete: () => {
        presented.current = false
        const empty = { choices: {}, reviewed: [] }
        setDraft(empty)
        if (key) writeConfirmationDraft(key, empty)
      },
    })
  })

  function choose(makeChoice: (group: Group, cardId: string) => Choice) {
    if (!card) return
    const [id, items] = card
    const eligible = new Set(groups.map(groupId))
    const next = Object.fromEntries(Object.entries(choices).filter(([choiceId]) => eligible.has(choiceId)))
    for (const group of items) next[groupId(group)] = makeChoice(group, id)
    const completed = [...new Set([...reviewed, id])]
    const summary = cards.every(([cardId]) => completed.includes(cardId))
    setDraft({ ...draft, choices: next, reviewed: completed, feedback: undefined,
      summary, submissionId: summary ? crypto.randomUUID() : undefined })
  }

  function setFeedback(text?: string, submission?: ConfirmationFeedbackSubmission) {
    if (!card) return
    const [cardId] = card
    setDraft(previous => ({ ...previous, feedback: text === undefined
      ? previous.feedback?.cardId === cardId ? undefined : previous.feedback : { cardId, text, submission } }))
  }

  return { groups, card, index, count: cards.length, feedback, summary, choose, setFeedback,
    needsNewFinalChoice: !summary && unreviewed < 0 && !!cards.length,
    last: !!card && cards.every(item => item[0] === card[0] || reviewedCard(item)),
  }
}
