import { Alert, Button, Checkbox, Input, Modal } from 'antd'
import { useState } from 'react'
import { StudioChaptersService, type ChapterRead, type DraftRead, type PlanDecision, type SourceReference } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { referenceLabel } from '../../../chapter/components/ReferenceDecision'
import { SOURCE_POLICY_VERSION } from '../../../chapter/components/SourceExplanationsEditor'
import type { AutomaticReading } from '../../../chapter/components/ReferenceReader'

type Props = {
  chapterId: string
  draft: DraftRead
  question: SourceReference & { options: Record<string, string> }
  decision: PlanDecision
  disabled: boolean
}

/** 只改最新章节中同一原文位置的指代。自动身份仅在本次选择需要时转成人工身份。 */
function preview(chapter: ChapterRead, { draft, question, decision }: Props) {
  const identities = [...(chapter.source_identities ?? [])]
  const reading: AutomaticReading = chapter.understanding ?? {}
  const matches = (r: SourceReference) => r.start === question.start && r.end === question.end && r.excerpt === question.excerpt
  const manual = identities.flatMap(owner => (owner.references ?? []).filter(matches).map(ref => ({ owner, ref })))
  const current = manual[0]?.ref ?? reading.references?.find(matches)
  const target = decision.target
  for (const mention of reading.mentions ?? []) {
    const { start, end, excerpt, name, identity_id: id } = mention
    if (!mention.needs_review && !identities.some(row => row.id === id)) {
      identities.push({ start, end, excerpt, name, id, source: 'manual', mentioned_only: false })
    }
  }
  const selected = identities.find(row => row.id === target)
  const owner = manual[0]?.owner ?? selected ?? identities.find(row => !row.needs_review)
  const conflict = !decision.adapted && !!manual.length
  const label = current && referenceLabel({ identity: owner, reference: current, identities })
  if (decision.adapted || !owner || !current || current.needs_review || owner.needs_review || manual.length > 1 ||
      draft.raw_text !== chapter.raw_text || (target && (!selected || selected.needs_review || selected.name !== question.options[target]))) {
    return { label, conflict }
  }
  const { start, end, excerpt, evidence } = current
  const next: SourceReference = { start, end, excerpt, evidence, origin: '人工决定',
    targets: target ? [target] : [], certainty: target ? '已确定' : '有意留白',
    excluded: current.excluded?.filter(id => id !== target) }
  const needed = new Set([owner.id, target, ...(next.excluded ?? [])])
  const source_identities = identities.filter(row => chapter.source_identities?.includes(row) || needed.has(row.id))
    .map(row => row !== owner ? row : { ...row, references: [...(row.references ?? []).filter(r => r !== current), next] })
  return { label, conflict, source_identities }
}

export function StoryboardFeedback(props: Props) {
  const { chapterId, decision, question, disabled } = props
  const t = useUiText()
  const [chapter, setChapter] = useState<ChapterRead>()
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [note, setNote] = useState(decision.adaptation ?? '')
  const { start, end, excerpt } = question
  const explanations = chapter?.source_explanations ?? []
  const related = explanations.filter(row => row.start === start && row.end === end)
  const plan = chapter && preview(chapter, props)
  const valid = decision.adapted
    ? chapter?.raw_text === props.draft.raw_text && note.trim() && !related.some(row => row.text === note.trim())
    : plan?.source_identities && (!plan.conflict || checked)
  const load = async () => {
    setBusy(true)
    setChecked(false)
    setStatus('')
    try {
      const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
      setChapter(data ?? undefined)
    } catch {
      setStatus(t('读取章节失败，请重试'))
    } finally {
      setBusy(false)
    }
  }
  const submit = async () => {
    if (!chapter || !valid || busy || disabled || status) return
    setBusy(true)
    try {
      await StudioChaptersService.updateChapterApiV1StudioChaptersChapterIdPatch({ chapterId, requestBody: {
        expected_basis_version: chapter.basis_version,
        ...(decision.adapted ? { source_explanations: [...explanations, {
          id: crypto.randomUUID(), start, end, excerpt, text: note.trim(),
          source_version: props.draft.source_version, policy_version: SOURCE_POLICY_VERSION,
        }] } : { source_identities: plan?.source_identities }),
      } })
      setChapter(undefined)
      setStatus(t('已反馈到章节'))
    } catch {
      setStatus(t('未确认保存，请重新核对最新章节'))
    } finally {
      setBusy(false)
    }
  }
  const choice = decision.target ? question.options[decision.target] : t('有意留白')
  return <span onKeyDownCapture={event => {
    if (!chapter || event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.stopPropagation()
    if (!busy) setChapter(undefined)
  }}>
    <Button disabled={disabled} loading={busy && !chapter} onClick={load}>{t('反馈到章节')}</Button>
    {!chapter && <span role="status">{status}</span>}
    <Modal centered className="storyboard-decision-dialog" cancelText={t('暂不反馈')} open={!!chapter} title={t('核对原意纠正')} onCancel={() => !busy && setChapter(undefined)}
      onOk={submit} okText={t('确认为故事设定并反馈')} confirmLoading={busy}
      okButtonProps={{ disabled: disabled || !valid || !!status }}>
      <p>{chapter?.title} · {question.start + 1}–{question.end}「{question.excerpt}」</p>
      <p>{t('最新章节')} · {plan?.label || t('未找到对应判断')}</p>
      {related.map(row => <p key={row.id}>{t('已有解释')} · {row.text}</p>)}
      {decision.adapted ? <>
        <p>{t('新增章节补充解释，保留原文与人工指代。')}</p>
        <Input.TextArea aria-label={t('故事设定说明')} disabled={busy} maxLength={10000}
          value={note} onChange={event => setNote(event.target.value)} />
      </> : <p>{t('拟反馈')} · {choice}</p>}
      <p>{t('影响本章此处判断和后续新方案。现有方案、改编与已交付画布保持不变。')}</p>
      {plan?.conflict && <Alert type="warning" message={t('人工决定冲突')}
        description={<Checkbox checked={checked} onChange={e => setChecked(e.target.checked)}>{t('确认替换这条人工决定')}</Checkbox>} />}
      {chapter && (chapter.raw_text !== props.draft.raw_text || (!decision.adapted && !plan?.source_identities)) && <p>
        {Array.from(chapter.raw_text ?? '').slice(Math.max(0, start - 24), end + 24).join('')} · {t('原文或身份依据已变化，请先到章节核对。')}</p>}
      {status && <Button disabled={busy} onClick={load}>{status}</Button>}
    </Modal>
  </span>
}
