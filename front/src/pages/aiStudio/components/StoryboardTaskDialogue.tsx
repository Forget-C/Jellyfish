import { Button, Input, type ButtonProps } from 'antd'
import { useEffect, useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { bindChatSession } from '../../../services/chatSession'
import { StudioDirectingService, type StoryboardAnswer, type StoryboardHistory } from '../../../services/generated'
import { useCurrentUser } from '../../../store/useCurrentUser'
import { readWorkDraft, removeWorkDraft, workDraftPrefix, writeWorkDraft } from '../../../store/workDraft'
import { useUiText } from '../../../uiText'
import { StoryboardFailureSections } from '../directing/StoryboardFailureSections'
import { StoryboardIssueSections } from '../directing/StoryboardIssueSections'

type Scope = { taskId: string; projectId: string; chapterId: string; sequenceId: string }
type Card = { history: StoryboardHistory; questionId?: string; revision?: string }

async function readCard(scope: Scope): Promise<Card> {
  const { data } = await bindChatSession('storyboard', scope.taskId).snapshot()
  if (data?.kind !== 'storyboard' || data.session_id !== scope.taskId ||
      !('pending_question' in data.history && 'tool_calls' in data.history)) throw new Error('Invalid storyboard')
  const history = data.history
  if (history.failure && history.failed_suggestion !== 'closed') {
    const retry = await StudioDirectingService.directingStoryboardRetryBasis(scope)
    return { history, questionId: scope.taskId + (history.failed_suggestion === 'regenerate' ? ':regenerate' : ''),
      revision: retry.data?.basis.token }
  }
  return { history, questionId: history.pending_question?.id, revision: history.pending_question?.draft_revision }
}

/** 只在场次交互任务上打开原卡。章节草稿的答复由章节编辑窗口处理。 */
export function StoryboardTaskDialogue({ taskId, projectId, chapterId, sequenceId, stage, workbench }:
  Scope & { stage?: string; workbench: boolean }) {
  const uiText = useUiText()
  const { user } = useCurrentUser()
  const [interactive, setInteractive] = useState(stage === 'awaiting_storyboard_answer')
  const [open, setOpen] = useState(false)
  const [card, setCard] = useState<Card>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<StoryboardAnswer>()
  const scope = { taskId, projectId, chapterId, sequenceId }
  const prefix = user && workDraftPrefix('storyboard', user, projectId) + 'feedback:' + taskId + ':'
  const key = prefix && card?.questionId && card.revision && prefix + card.questionId + ':' + card.revision
  const history = card?.history
  const question = history?.pending_question
  const failure = history?.failure
  useEffect(() => {
    if (interactive) return
    const request = StudioDirectingService.directingStoryboardGet({ taskId, projectId, chapterId, sequenceId })
    void request.then(({ data }) => setInteractive(!!data?.interactive)).catch(() => {})
    return () => request.cancel()
  }, [taskId, projectId, chapterId, sequenceId, interactive])
  useEffect(() => {
    setPending(undefined)
    if (!key) return
    try {
      const draft = readWorkDraft(key)?.answer
      if (draft?.action === 'opinion' && draft.question_id === card?.questionId && draft?.draft_revision === card?.revision &&
        typeof draft?.opinion === 'string' && typeof draft.feedback_id === 'string') {
        setPending({ question_id: draft.question_id, draft_revision: draft.draft_revision, action: 'opinion',
          opinion: draft.opinion, feedback_id: draft.feedback_id })
      }
    } catch { setNotice(uiText('无法读取暂存意见。')) }
  }, [key, card?.questionId, card?.revision, uiText])
  if (!interactive || !user) return null

  async function toggle() {
    if (open) { setOpen(false); return }
    setBusy(true)
    setNotice('')
    try {
      setCard(await readCard(scope))
      setOpen(true)
    } catch { setNotice(uiText('暂时无法读取分镜对话，请稍后重试。')) }
    finally { setBusy(false) }
  }

  function change(opinion: string) {
    if (!key || !card?.questionId || !card.revision) return
    const answer: StoryboardAnswer = { question_id: card.questionId, draft_revision: card.revision,
      action: 'opinion', opinion, feedback_id: crypto.randomUUID() }
    setPending(answer)
    setNotice('')
    try { writeWorkDraft(key, { answer }) }
    catch { setNotice(uiText('无法暂存意见，请保留当前页面。')) }
  }

  async function send(action: StoryboardAnswer['action']) {
    if (!key || !card?.questionId || !card.revision || busy) return
    const requestBody = action === 'opinion' ? pending : { action, question_id: card.questionId, draft_revision: card.revision,
      feedback_id: failure ? crypto.randomUUID() : undefined }
    if (!requestBody) return
    setBusy(true)
    setNotice('')
    try {
      const receipt = await bindChatSession('storyboard', taskId).answer({ turnId: taskId, requestBody }, true)
      setNotice(receipt.turn_id !== taskId ? uiText('已受理关联任务') + ' · ' + receipt.turn_id :
        action === 'opinion' ? uiText('已收到意见') : uiText('已收到决定'))
      setPending(undefined)
      try { removeWorkDraft(key) } catch { setNotice(uiText('已收到提交，暂存未清除。')) }
      try { setCard(await readCard(scope)) }
      catch { setCard(undefined); setNotice(uiText('已收到提交，请重新打开对话核对结果。')) }
    } catch { setNotice(uiText('提交结果未确认，请核对原卡后重试。')) }
    finally { setBusy(false) }
  }

  const button = (props: Pick<ButtonProps, 'onClick' | 'disabled' | 'children'>) => workbench
    ? <WorkbenchButton size="small" {...props} /> : <Button size="small" {...props} />
  return <div className="mt-2 space-y-2 break-words text-sm">
    {button({ onClick: toggle, disabled: busy, children: uiText(open ? '收起对话' : '分镜对话') })}
    {open && history && <>
      {history.messages.map(item => <p key={item.id}>{item.text}</p>)}
      {question && <StoryboardIssueSections reason={question.question} impact={question.impact} suggestion={question.suggestion} />}
      {failure && <StoryboardFailureSections issues={failure.issues} stopReason={failure.stop_reason}
        retained={failure.draft_retained} suggestion={uiText(history.failed_suggestion === 'closed'
          ? '建议已关闭' : history.failed_suggestion === 'regenerate' ? '重新生成整份分镜' : '核对失败原因，提出纠错意见。')} />}
      {key && <>
        <p>{uiText('提交意见会调用模型。明确要求修改可能继续执行或发起关联任务。')}</p>
        <Input.TextArea aria-label={uiText('分镜意见')} disabled={busy} maxLength={failure ? 2000 : 16000}
          value={pending?.opinion ?? ''} onChange={event => change(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          {button({ disabled: busy || !pending?.opinion?.trim(), onClick: () => send('opinion'), children: uiText('提交意见') })}
          {question && button({ disabled: busy || !!pending?.opinion, onClick: () => send('agree'), children: uiText('同意建议') })}
          {button({ disabled: busy || !!pending?.opinion, onClick: () => send('reject'), children: uiText('拒绝建议') })}
        </div>
      </>}
    </>}
    {notice && <p role="status">{notice}</p>}
  </div>
}
