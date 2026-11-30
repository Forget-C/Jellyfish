import { Input } from 'antd'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatChoice, WorkbenchChatDecision } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantEditConflict, CanvasAssistantEditGroup, CanvasAssistantReadContext, CanvasDocument, GenerationCanvasEdge } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { AssistantCardSummary } from './AssistantCardSummary'

export type Retry = (sourceId: string, groupId: string, decisionId: string, cardId?: string, feedback?: string) => Promise<boolean>
export type KeepCurrent = (sourceId: string, groupId: string, decisionId: string) => Promise<boolean>
export type WriteConflict = {
  identity: string
  sourceId: string
  groupId: string
  decisionId: string
  fields: CanvasAssistantEditConflict[]
  group: Pick<CanvasAssistantEditGroup, 'title' | 'edits' | 'review_cards'>
  context?: CanvasAssistantReadContext | null
  waiting?: { requestId: string; writing: boolean }
}

export function AssistantWriteConflicts({ document, cardTitles, storageKey, conflicts, cardOrder, keepCurrent, retryConflict, retryBlockedReason,
  openApproval, focusResult }: {
  document: CanvasDocument
  cardTitles: Readonly<Record<string, string>>
  storageKey: string
  conflicts: WriteConflict[]
  cardOrder: string[]
  keepCurrent: KeepCurrent
  retryConflict?: Retry
  retryBlockedReason?: string
  openApproval: (requestId: string) => void
  focusResult: () => void
}) {
  const uiText = useUiText()
  const [reviewing, setReviewing] = useState(() => {
    try { return localStorage.getItem(storageKey) === '1' } catch { return false }
  })
  const [selectedId, setSelectedId] = useState<string>()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [operation, setOperation] = useState<{ key: string; action: string }>()
  const [errors, setErrors] = useState<ReadonlySet<string>>(new Set())
  const [feedback, setFeedback] = useState<Record<string, string>>({})
  const container = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLElement>(null)
  const startButton = useRef<HTMLElement>(null)
  const choiceButtons = useRef(new Map<string, HTMLButtonElement>())
  const returnToCard = useRef<string | undefined>(undefined)
  const requestedReapproval = useRef<string | undefined>(undefined)
  const moveFocus = useRef(false)

  const byCard = new Map<string, WriteConflict[]>()
  const proposedNames = new Map<string, string>()
  for (const conflict of conflicts) {
    for (const { card_id, card_name } of conflict.group.edits) {
      proposedNames.set(card_id, conflict.context?.display_titles?.['card:' + card_id] || card_name)
    }
    for (const id of new Set(conflict.fields.map(field => field.card_id))) {
      const groups = byCard.get(id) ?? []
      groups.push(conflict)
      byCard.set(id, groups)
    }
  }
  const cardIds = cardOrder.filter(id => byCard.has(id))
  const actionable = cardIds.filter(id => byCard.get(id)?.some(group => !group.waiting))
  const previousPosition = selectedId ? cardOrder.indexOf(selectedId) : -1
  const first = actionable.find(id => cardOrder.indexOf(id) > previousPosition) ?? actionable[0] ?? cardIds[0]
  const currentId = reviewing ? (selectedId && byCard.has(selectedId) ? selectedId : first) : undefined
  const currentGroups = currentId ? byCard.get(currentId) ?? [] : []
  const reapprovalReady = currentGroups.some(group => group.identity === requestedReapproval.current && group.waiting)

  const showReview = useCallback((value: boolean, id?: string) => {
    if (value) returnToCard.current = id
    moveFocus.current = true
    setSelectedId(id)
    setReviewing(value)
    try { localStorage.setItem(storageKey, value ? '1' : '0') } catch { /* Keep the current view in memory. */ }
  }, [storageKey])

  useLayoutEffect(() => {
    const advanced = currentId && selectedId !== currentId
    if (advanced) setSelectedId(currentId)
    const focused = window.document.activeElement
    if (reviewing && selectedId && !currentId) {
      if (focused === window.document.body) focusResult()
      showReview(false)
      return
    }
    if (moveFocus.current || (advanced && selectedId && (focused === window.document.body || container.current?.contains(focused)))) {
      moveFocus.current = false
      if (currentId) heading.current?.focus()
      else (choiceButtons.current.get(returnToCard.current ?? '') ?? startButton.current)?.focus()
    }
    if (reapprovalReady) {
      requestedReapproval.current = undefined
      if (focused === window.document.body) heading.current?.focus({ preventScroll: true })
    }
  }, [currentId, selectedId, reviewing, focusResult, showReview, reapprovalReady])

  function cardName(id: string) {
    const card = document.cards?.find(item => item.id === id)
    return document.display_titles?.['card:' + id] || (card && 'name' in card && card.name)
      || proposedNames.get(id) || (card?.type && cardTitles[card.type]) || id
  }

  async function handle(key: string, action: string, submit: () => Promise<boolean>) {
    if (operation) return
    setOperation({ key, action })
    if (action !== 'keep') requestedReapproval.current = key
    setErrors(current => {
      const next = new Set(current)
      next.delete(key)
      return next
    })
    try {
      if (!await submit()) throw new Error('Conflict decision failed')
    } catch {
      if (requestedReapproval.current === key) requestedReapproval.current = undefined
      setErrors(current => new Set(current).add(key))
    } finally {
      setOperation(undefined)
    }
  }

  if (!cardIds.length) return null

  return <div ref={container}>
    <WorkbenchChatDecision title={uiText('处理写入冲突')}
      meta={currentId ? uiText('第 {{step}} / {{total}} 张', { step: cardOrder.indexOf(currentId) + 1, total: cardOrder.length })
        : uiText('{{count}} 张卡待处理', { count: cardIds.length })}>
      {currentId ? <>
        <strong ref={heading} tabIndex={-1}>{uiText(cardName(currentId))}</strong>
        <div className="canvas-assistant-conflicts">
          {currentGroups.map(conflict => {
            const { identity: key, sourceId, groupId, decisionId, group, fields, waiting } = conflict
            const fieldKey = JSON.stringify([key, currentId])
            const draft = feedback[fieldKey]
            const blockedReason = operation
              ? operation.key === key ? undefined : uiText('正在提交另一改动组的决定。')
              : retryBlockedReason
            const { affected, links } = groupScope(conflict, document.edges ?? [], cardName)
            const wholeGroup = affected.size > 1 || links.size > 0
            const currentFields = fields.filter(field => field.card_id === currentId)
            return <section key={key}>
              <strong>{uiText(group.title)}</strong>
              {currentFields.map((field, index) => {
                const edit = group.edits.find(item => item.card_id === field.card_id
                  && JSON.stringify(item.target) === JSON.stringify(field.target))
                const removed = field.target.kind !== 'add_canvas_card' && !document.cards?.some(card => card.id === field.card_id)
                return <div key={index} className="canvas-assistant-conflict-values">
                  <dl>
                    <dt>{uiText('原值')}</dt><dd>{field.original ?? edit?.before ?? '—'}</dd>
                    <dt>{uiText('画布当前值')}</dt><dd>{removed ? uiText('已删除') : field.current ?? '—'}</dd>
                    <dt>{uiText('建议值')}</dt><dd>{field.suggested ?? edit?.after ?? '—'}</dd>
                  </dl>
                </div>
              })}
              {wholeGroup && <div className="canvas-assistant-conflict-scope">
                <small>{uiText('整组影响范围')}</small>
                <p>{[...affected.values()].map(name => uiText(name)).join('、')}</p>
                {links.size > 0 && <ul>{[...links].map(([id, { from, to, ports }]) => <li key={id}>
                  <span>{uiText(from)}{to && ' → ' + uiText(to)}</span>
                  {ports && <small>{' · ' + ports}</small>}
                </li>)}</ul>}
              </div>}
              {!wholeGroup && group.edits.length > currentFields.length && <small>{uiText('此决定适用于整个改动组。')}</small>}
              {waiting ? <div className="wb-chat-decision-actions">
                <small>{uiText(waiting.writing ? '正在写入' : '待重新批准')}</small>
                {!waiting.writing && <WorkbenchButton variant="secondary" onClick={() => openApproval(waiting.requestId)}>
                  {uiText('查看新差异')}
                </WorkbenchButton>}
              </div> : <div className="wb-chat-decision-actions">
                <WorkbenchButton variant="quiet" disabled={!!operation} loading={operation?.key === key && operation.action === 'keep'}
                  onClick={() => void handle(key, 'keep', () => keepCurrent(sourceId, groupId, decisionId))}>
                  {uiText(wholeGroup ? '整组保留当前值' : '保留当前值')}
                </WorkbenchButton>
                <WorkbenchButton variant="secondary" disabled={!!operation || !retryConflict}
                  loading={operation?.key === key && operation.action === 'retry'}
                  onClick={() => retryConflict && void handle(key, 'retry', () => retryConflict(sourceId, groupId, decisionId))}>
                  {uiText(wholeGroup ? '重新预演整组' : '仍采用建议值')}
                </WorkbenchButton>
                {draft === undefined && group.edits.some(edit => edit.card_id === currentId) &&
                  <WorkbenchButton variant="quiet" disabled={!!operation || !retryConflict}
                    onClick={() => setFeedback(current => ({ ...current, [fieldKey]: '' }))}>{uiText('输入修订意见')}</WorkbenchButton>}
              </div>}
              {!waiting && draft !== undefined && <form className="canvas-assistant-conflict-feedback" onSubmit={event => {
                event.preventDefault()
                if (!retryConflict || !draft.trim()) return
                void handle(key, 'revise', () => retryConflict(sourceId, groupId, decisionId, currentId, draft.trim()))
              }}>
                <Input.TextArea autoFocus rows={2} maxLength={16000} aria-label={uiText('修订意见')} value={draft}
                  onChange={event => setFeedback(current => ({ ...current, [fieldKey]: event.target.value }))} />
                <WorkbenchButton htmlType="submit" variant="secondary" disabled={!!operation || !retryConflict || !draft.trim()}
                  loading={operation?.key === key && operation.action === 'revise'}>{uiText('提交修订意见')}</WorkbenchButton>
              </form>}
              {!waiting && blockedReason && <small>{blockedReason}</small>}
              {errors.has(key) && <p role="alert">{uiText('未能处理写入冲突，请重试。')}</p>}
            </section>
          })}
        </div>
        <div className="wb-chat-decision-actions">
          <WorkbenchButton variant="quiet" onClick={() => showReview(false)}>{uiText('返回总览')}</WorkbenchButton>
        </div>
      </> : <>
        <AssistantCardSummary names={cardIds.map(cardName)} showSingleCount={false} />
        <details className="canvas-assistant-approval-details" open={detailsOpen}>
          <summary onClick={event => { event.preventDefault(); setDetailsOpen(open => !open) }}>
            {uiText('查看冲突明细')}
          </summary>
          <div className="wb-chat-decision-choices">
            {cardIds.map(id => {
              const groups = byCard.get(id) ?? []
              const statuses = new Set(groups.map(({ identity, waiting }) => {
                if (waiting) return waiting.writing ? '正在写入' : '待重新批准'
                if (operation?.key === identity) return '正在处理'
                return errors.has(identity) ? '处理失败' : '待处理'
              }))
              return <WorkbenchChatChoice key={id} buttonRef={element => {
                if (element) choiceButtons.current.set(id, element)
                else choiceButtons.current.delete(id)
              }} description={[...statuses].map(status => uiText(status)).join(' · ')}
                onChoose={() => showReview(true, id)}>{uiText(cardName(id))}</WorkbenchChatChoice>
            })}
          </div>
        </details>
        <div className="wb-chat-decision-actions">
          <WorkbenchButton ref={startButton} variant="primary" onClick={() => showReview(true)}>{uiText('逐卡处理')}</WorkbenchButton>
        </div>
      </>}
    </WorkbenchChatDecision>
  </div>
}

type ScopeEdge = Pick<GenerationCanvasEdge, 'source_card' | 'target_card'> & Partial<Pick<GenerationCanvasEdge, 'source_port' | 'target_port'>>

function groupScope({ group, context }: WriteConflict, currentEdges: GenerationCanvasEdge[], cardName: (id: string) => string) {
  const affected = new Map(group.review_cards.map(id => [id, cardName(id)]))
  const links = new Map<string, { from: string; to?: string; ports?: string }>()
  const historicalEdges = (context?.edges ?? []) as Partial<GenerationCanvasEdge>[]
  const edges = new Map(historicalEdges.filter((edge): edge is GenerationCanvasEdge =>
    typeof edge.id === 'string' && typeof edge.source_card === 'string' && typeof edge.target_card === 'string')
    .map(edge => [edge.id, edge]))
  for (const edge of currentEdges) edges.set(edge.id, edge)

  function addLink(id: string, edge: ScopeEdge) {
    const from = affected.get(edge.source_card) ?? cardName(edge.source_card)
    const to = affected.get(edge.target_card) ?? cardName(edge.target_card)
    affected.set(edge.source_card, from)
    affected.set(edge.target_card, to)
    const ports = edge.source_port && edge.target_port ? edge.source_port + ' → ' + edge.target_port : undefined
    links.set(id, { from, to, ports })
  }

  for (const { card_id, target, before } of group.edits) {
    if (!affected.has(card_id)) affected.set(card_id, cardName(card_id))
    if ('source_card' in target) addLink(target.connection_id, target)
    else if ('reference_card_id' in target) {
      affected.set(target.reference_card_id, '图片内容卡')
      addLink(target.edge_id, { source_card: target.reference_card_id, source_port: 'image', target_card: card_id, target_port: 'first_frame' })
    } else if ('use' in target) addLink(target.identity, target.use)
    else if ('movement_card_id' in target) {
      affected.set(target.movement_card_id, cardName(target.movement_card_id))
      if (target.copy_card_id) affected.set(target.copy_card_id, '运镜卡')
      const edge = edges.get(target.connection_id)
      if (edge) addLink(edge.id, edge)
    } else if ('edge_id' in target) {
      const edge = edges.get(target.edge_id)
      if (edge) addLink(edge.id, edge)
      else links.set(target.edge_id, { from: before || '断开连线' })
    } else if (target.kind === 'delete_card') {
      for (const edge of edges.values()) {
        if (edge.source_card === card_id || edge.target_card === card_id) addLink(edge.id, edge)
      }
    }
  }
  return { affected, links }
}
