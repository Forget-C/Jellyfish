import { canvasDraftKey, readCanvasItem, storeCanvasItem } from './canvasDraft'
import { useUiText } from '../../../uiText'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasSelectionItem, CanvasSelectionResult, CanvasDiagnostic, CanvasNodeRead, CanvasPrecheck, CanvasRunSubmit, CanvasRuntimeEvent, CanvasResolvedOutput, CanvasSnapshot } from '../../../services/generated'
import { connectEventStream } from '../../../services/eventStream'
import type { StreamConnection } from '../../../services/eventStream'

/** 画布各阅读入口使用同一可读运行状态，不向用户暴露传输枚举。 */
export const canvasNodeStatusLabels: Record<string, string> = { waiting: '等待上游', queued: '排队中', running: '运行中', succeeded: '已完成', failed: '失败 · 未完成', cancelled: '已取消 · 未完成', blocked: '已阻止 · 未完成' }
export const canvasNodeStageLabels: Record<string, string> = { submission_unknown: '待核实', tracking_stopped: '已停止跟踪', queued: '排队中', generating: '生成中', archiving: '归档中', cancelling: '取消中，等待任务终态', finished: '已结束' }

export const canvasNodeLabel = (node?: CanvasNodeRead) => node &&
  (node.stage === 'submission_unknown' || node.stage === 'tracking_stopped' ? canvasNodeStageLabels[node.stage] : canvasNodeStatusLabels[node.status])

export const activeNode = (node?: CanvasNodeRead) => !!node && ['waiting', 'queued', 'running'].includes(node.status)
/** 历史视频可在升级后恢复为当前输出，节点仍记录原结算事实。 */
export const resultOnlyInHistory = (node: CanvasNodeRead | undefined, outputs: CanvasResolvedOutput[]) =>
  node?.status === 'succeeded' && !node.current_output_updated &&
  !(node.result_set_id && outputs.some(output => output.result_set_id === node.result_set_id))

type RuntimeSnapshot = CanvasSnapshot & { outputScope?: string }
const empty = (): RuntimeSnapshot => ({ cursor: 0, runs: [], current_outputs: {} })
const describe = (reason: unknown) => reason instanceof ApiError && reason.body?.data?.code
  ? `${reason.body.data.code}: ${reason.body.data.message}` : '请求结果未知，请核实原请求；不会自动重复生成'
export type SelectionResult = CanvasSelectionResult | { card_id: string, status: 'skipped', message: string }
type Selection = { commands: CanvasSelectionItem[], results: SelectionResult[] }
type Pending = { cardId: string; command: CanvasRunSubmit }

/** Runtime is an observation projection, never an editable CanvasDocument. Unknown
 * submission outcomes keep the exact durable command until its receipt is known. */
export function useGenerationCanvasRuntime(projectId: string, canvasId: string | null, prepareCommittedEdit: () => Promise<{ revision: number } | undefined>, canEdit: () => boolean, savedRevision?: number, takeover = 0) {
  const uiText = useUiText()
  const scope = `${projectId}:${canvasId}`, key = canvasDraftKey(projectId, canvasId ?? '', 'run')
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot>(empty)
  const [connection, setConnection] = useState<StreamConnection>('connecting')
  const [preview, setPreview] = useState<CanvasPrecheck>()
  const [checking, setChecking] = useState<string>()
  const [submitting, setSubmitting] = useState(false)
  const [checkedReceipt, setCheckedReceipt] = useState<boolean>()
  const [unconfirmed, setUnconfirmed] = useState(false)
  const selectionKey = key + ':selection'
  const [selection, setSelection] = useState<Selection>()
  const unresolved = selection?.results.some(item => item.status === 'unknown')
  const [pending, setPending] = useState<Pending>()
  const [error, setError] = useState('')
  const [staleIssue, setStaleIssue] = useState<CanvasDiagnostic>()
  const [staleRunCardId, setStaleRunCardId] = useState<string>()
  const [storageBlocked, setStorageBlocked] = useState(false)
  const [cancelling, setCancelling] = useState<Set<string>>(new Set())
  const cancelRequests = useRef(new Set<string>())
  const state = useRef({ scope, generation: 0, snapshotRequest: 0, previewGeneration: -1, checking: false, submitting: false, pending: undefined as Pending | undefined })
  // A task cursor does not identify a saved document revision. Both save and
  // stream snapshots reconcile through a fresh read, ordered by request epoch.
  const refreshSnapshot = useCallback(() => {
    const current = state.current
    if (!canvasId || current.scope !== scope) return
    const request = ++current.snapshotRequest, generation = current.generation
    void Canvases.canvasRuntime({ projectId, canvasId }).then(response => {
      if (state.current !== current || request !== current.snapshotRequest || generation !== current.generation || !response.data) return
      const next = response.data
      setSnapshot(previous => next.cursor >= previous.cursor ? { ...next, outputScope: scope } : previous)
    }).catch(() => {
      if (state.current === current && request === current.snapshotRequest && generation === current.generation) setError(uiText("输出状态读取失败，请重开后重试"))
    })
  }, [uiText, projectId, canvasId, scope])
  useEffect(() => {
    const s = { scope, generation: 0, snapshotRequest: 0, previewGeneration: -1, checking: false, submitting: false, pending: undefined as Pending | undefined }
    state.current = s
    cancelRequests.current = new Set(); setCancelling(new Set())
    setSnapshot(empty()); setPreview(undefined); setChecking(undefined); setSubmitting(false); setPending(undefined); setCheckedReceipt(undefined); setUnconfirmed(false); setError(''); setStaleIssue(undefined); setStaleRunCardId(undefined); setStorageBlocked(false); setConnection('connecting')
    if (!canvasId) return
    try {
      setSelection(readCanvasItem<Selection>(selectionKey, selectionKey, item =>
        Array.isArray(item?.commands) && Array.isArray(item.results)))
      const saved = readCanvasItem<Pending>(key, `jellyfish:generation-run:${scope}`, item =>
        typeof item?.cardId === 'string' && typeof item.command?.request_id === 'string' && typeof item.command?.preview_token === 'string')
      if (saved) { s.pending = saved; setPending(saved) }
    } catch { setStorageBlocked(true); setError(uiText("运行回执保护记录无法读取；请恢复浏览器存储并刷新后再执行")) }
    const stream = connectEventStream<CanvasRuntimeEvent>({
      url: async () => {
        const response = await Canvases.canvasStreamConnection({ projectId, canvasId })
        if (!response.data?.url) throw new Error('missing stream connection')
        return response.data.url
      },
      onConnection: next => { if (s === state.current) setConnection(next) },
      onEvent: event => {
        if (s !== state.current || event.canvas_id !== canvasId || event.version !== 1) return
        if (event.type === 'snapshot' || event.type === 'processor.updated') { refreshSnapshot(); return }
        // 其他窗口受理的运行在节点事件中没有制作位置，发布后用正式快照补齐归属。
        if (event.type === 'run.finished') refreshSnapshot()
        const node = event.type === 'run.finished' ? undefined : event.payload.node as CanvasNodeRead | undefined
        if (event.type !== 'run.finished' && !node) throw new Error('missing runtime node')
        setSnapshot(previous => {
          if (event.cursor <= previous.cursor) return previous
          const runs = [...previous.runs], outputs = { ...(event.payload.current_outputs as CanvasSnapshot['current_outputs'] | undefined || previous.current_outputs) }
          if (event.type === 'run.finished') {
            const index = runs.findIndex(run => run.id === event.payload.run_id)
            if (index >= 0) runs[index] = { ...runs[index], lifecycle: 'finished' }
          } else {
            // Each node envelope carries canonical cumulative text, including final
            // replacement text. Never append the same delta to a restored snapshot.
            if (!node) return previous
            let index = runs.findIndex(run => run.id === node.run_id)
            if (index < 0) { index = runs.length; runs.push({ id: node.run_id, canvas_id: canvasId, lifecycle: 'active', nodes: [] }) }
            const nodes = [...runs[index].nodes], position = nodes.findIndex(item => item.id === node.id)
            if (position < 0) nodes.push(node); else nodes[position] = node
            const acceptedAt = event.payload.accepted_at
            runs[index] = { ...runs[index], nodes, accepted_at: runs[index].accepted_at ?? (typeof acceptedAt === 'string' ? acceptedAt : undefined) }
            if (node.current_output_updated && !event.payload.current_outputs) outputs[node.card_id] = node.outputs
          }
          return { ...previous, cursor: event.cursor, runs, current_outputs: outputs, outputScope: event.payload.current_outputs ? scope : previous.outputScope }
        })
      },
    })
    return () => { stream.close(); if (s === state.current) state.current = { ...s, scope: '' } }
  }, [uiText, scope, canvasId, key, selectionKey, projectId, refreshSnapshot, takeover])
  // Ordinary saves can invalidate outputs without producing task events.
  useEffect(() => { if (savedRevision !== undefined) refreshSnapshot() }, [savedRevision, refreshSnapshot])
  const invalidate = (previewWasOpen = false) => {
    state.current.generation++
    setPreview(undefined)
    setStaleRunCardId(previewWasOpen ? preview?.card_id : undefined)
    setStaleIssue(previewWasOpen && preview ? {
      code: 'PREVIEW_STALE', message: uiText("画布内容已变化，请重新预检"), target: { card_id: preview.card_id }, blocks: ['run'],
    } : undefined)
  }
  const checkCards = async (ids: string[], single = false) => {
    const s = state.current, generation = s.generation
    if (!canvasId || s.scope !== scope || s.checking || s.submitting || s.pending || storageBlocked || !canEdit()) return
    s.checking = true; setChecking(ids[0]); setPreview(undefined); setError(''); setStaleIssue(undefined); setStaleRunCardId(undefined)
    try {
      const saved = await prepareCommittedEdit()
      if (!saved || s !== state.current || generation !== s.generation || !canEdit()) return
      const previews: CanvasPrecheck[] = []
      // 同一次核对只接受同一保存回执下的单卡输入，不展开上游或发起生成。
      for (const cardId of ids) {
        const response = await Canvases.canvasPrecheck({ projectId, canvasId, requestBody: { card_id: cardId, kind: 'single' } })
        if (s !== state.current || generation !== s.generation || !canEdit()) return
        if (response.data?.revision !== saved.revision || response.data.card_id !== cardId) {
          setError(uiText("画布已在其他窗口更新，请重新打开后预检"))
          return
        }
        previews.push(response.data)
      }
      if (single) {
        s.previewGeneration = generation
        setPreview(previews[0])
      }
      return previews
    } catch (reason) { if (s === state.current && generation === s.generation) setError(describe(reason)) }
    finally { if (s === state.current) { s.checking = false; setChecking(undefined) } }
  }
  // 先持久化原请求。断线后只用单卡回执接口查询，绝不补交。
  const submitSelection = async (items?: CanvasPrecheck[], skipped: SelectionResult[] = []) => {
    const s = state.current
    if (!canvasId || s.scope !== scope || s.submitting || s.checking || s.pending || storageBlocked) return
    if (items && (!items.length || unresolved || !canEdit() || items.some(item => !item.can_run || !item.preview_token))) return
    const commands = items?.map(item => ({ card_id: item.card_id, request_id: crypto.randomUUID(),
      preview_token: item.preview_token! })) ?? selection?.commands
    if (!commands) return
    s.submitting = true
    setSubmitting(true)
    setError('')
    const remember = (results: SelectionResult[]) => {
      if (s !== state.current) return
      const record = { commands, results: [...results, ...skipped] }
      storeCanvasItem(selectionKey, record)
      setSelection(record)
    }
    try {
      if (items) {
        remember(commands.map(({ card_id }) => ({ card_id, status: 'unknown' })))
        const { data } = await Canvases.canvasRunSelection({ projectId, canvasId, requestBody: commands })
        if (data) remember(data)
      } else if (selection) {
        const results = [...selection.results]
        for (const [index, item] of results.entries()) {
          if (item.status !== 'unknown' || s !== state.current) continue
          const { request_id, preview_token } = commands[index]
          try {
            const { data } = await Canvases.canvasRunReceipt({ projectId, canvasId, requestBody: { request_id, preview_token } })
            if (!data || data.card_id !== item.card_id) continue
            results[index] = { ...item, status: 'accepted', receipt: data }
          } catch (reason) {
            const issue = reason instanceof ApiError && reason.status === 409 ? reason.body?.data : undefined
            if (!issue || issue.target?.rejected_card !== item.card_id) {
              if (s === state.current) setError(describe(reason))
              continue
            }
            const status = issue.code === 'PREVIEW_STALE' ? 'stale' : issue.code === 'RUN_SCOPE_BUSY' ? 'busy' : 'blocked'
            results[index] = { ...item, status, message: issue.message }
          }
          remember(results)
        }
      }
    } catch (reason) {
      if (items && reason instanceof ApiError && [403, 404, 422].includes(reason.status)) {
        remember(commands.map(({ card_id }) => ({ card_id, status: 'blocked' })))
      }
      if (s === state.current) setError(describe(reason))
    } finally {
      if (s === state.current) { s.submitting = false; setSubmitting(false); refreshSnapshot() }
    }
  }
  const submit = async (resubmit = false, acknowledgedTaskId?: string) => {
    const s = state.current
    const checkingReceipt = !!s.pending && !(resubmit && unconfirmed)
    const checkingOnly = !canEdit()
    if (!canvasId || s.scope !== scope || s.submitting || storageBlocked || (!checkingReceipt && checkingOnly)) return
    setCheckedReceipt(undefined)
    if (!s.pending && (s.previewGeneration !== s.generation || !preview?.can_run || !preview.preview_token)) return
    const command = s.pending || { cardId: preview!.card_id, command: { request_id: crypto.randomUUID(), preview_token: preview!.preview_token!,
      acknowledge_duplicate_charge_for_task_id: acknowledgedTaskId } }
    s.submitting = true; setSubmitting(true); setError(''); setStaleIssue(undefined)
    try {
      const params = { projectId, canvasId, requestBody: command.command }
      if (!checkingReceipt) {
        storeCanvasItem(key, command)
        s.pending = command; setPending(command)
      }
      const response = await (checkingReceipt ? Canvases.canvasRunReceipt(params) : Canvases.canvasRunSubmit(params))
      if (s !== state.current) return
      if (checkingOnly || !canEdit()) {
        if (checkingReceipt) setCheckedReceipt(!!response.data)
        return
      }
      if (checkingReceipt && !response.data) {
        setUnconfirmed(true)
        return
      }
      if (!response.data || response.data.request_id !== command.command.request_id || response.data.canvas_id !== canvasId) throw new Error('invalid run receipt')
      storeCanvasItem(key)
      s.pending = undefined; setPending(undefined); setUnconfirmed(false); setPreview(undefined)
    } catch (reason) {
      if (s !== state.current) return
      if (!checkingReceipt && canEdit() && reason instanceof ApiError && [400, 403, 404, 409, 422].includes(reason.status)) {
        s.pending = undefined; setPending(undefined); setPreview(undefined)
        setUnconfirmed(false)
        try { storeCanvasItem(key) } catch { /* Original command remains safe to replay. */ }
        const issue: CanvasDiagnostic | undefined = reason.body?.data
        if (issue?.code === 'PREVIEW_STALE') {
          setStaleRunCardId(command.cardId)
          setStaleIssue(issue)
          return
        }
      }
      setError(s.pending ? describe(reason) : reason instanceof ApiError ? describe(reason) : uiText("运行回执保护无法保存，未提交运行；请恢复浏览器存储后重试"))
    } finally { if (s === state.current) { s.submitting = false; setSubmitting(false) } }
  }
  const cancel = async (runId: string, nodeId?: string) => {
    const s = state.current, id = nodeId || runId, requests = cancelRequests.current
    if (!canvasId || s.scope !== scope || requests.has(id) || !canEdit()) return
    requests.add(id); setCancelling(new Set(requests)); setError('')
    try {
      if (nodeId) await Canvases.canvasCancelNode({ projectId, canvasId, runId, nodeId })
      else await Canvases.canvasCancelRun({ projectId, canvasId, runId })
      // The command acknowledges intent only. The persistent stream remains the
      // authority for status, retained text and releasing an occupied card.
    } catch (reason) {
      if (s === state.current) setError(reason instanceof ApiError ? describe(reason) : uiText("取消请求结果未知，继续观察真实任务状态；可核实后再次请求取消"))
    } finally {
      requests.delete(id)
      if (s === state.current) setCancelling(new Set(requests))
    }
  }
  const nodes = snapshot.runs.flatMap(run => run.nodes)
  const latestNodes = Object.fromEntries(nodes.map(node => [node.card_id, node])) as Record<string, CanvasNodeRead>
  const busyCards = new Set(nodes.filter(activeNode).map(node => node.card_id))
  return { selection: selection?.results, submitSelection, snapshot, outputsVerified: snapshot.outputScope === scope, latestNodes, busyCards, connection, preview, checking, submitting, pending, checkedReceipt, unconfirmed, error, staleIssue, staleRunCardId, storageBlocked, invalidate, checkCards, precheck: (id: string) => checkCards([id], true), submit, cancelling, cancel }
}
