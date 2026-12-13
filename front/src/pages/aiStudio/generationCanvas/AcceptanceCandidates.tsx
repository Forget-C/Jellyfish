import type { ReactNode } from 'react'
import { sourceKey, type Candidate } from './promptRules'
import { Popover } from 'antd'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasResolvedOutput } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { associationSources, materialCandidateSourceIssue } from './associationSources'
import { CanvasAssociations } from './CanvasAssociations'
import { useCheckCard } from './CheckCardSession'
import { MediaPreview } from './MediaContentEditor'
import { useCardCandidates } from './useCardCandidates'

function useLinkedTargets() {
  const { document, targets, cardName } = useCheckCard()
  return new Map(targets.map(id => [id, document.display_titles?.[`card:${id}`] || `${cardName(id)} · ${id.slice(0, 8)}`]))
}

export function AcceptanceTargetCount() {
  const uiText = useUiText()
  const linked = useLinkedTargets()
  const label = uiText('关联目标 {{count}} 张', { count: linked.size })
  if (!linked.size) return <span>{label}</span>
  return <Popover trigger="click" placement="top" content={<ul className="canvas-association-list" aria-label={uiText('关联目标')}>
    {[...linked].map(([id, name]) => <li key={id}>{name}</li>)}
  </ul>}>
    <WorkbenchButton size="small" variant="quiet">{label}</WorkbenchButton>
  </Popover>
}

/** 使用标记只表达要求的覆盖范围，和执行选择、历史结论相互独立。 */
export function AcceptanceCandidates({ children }: { children: (candidates: Candidate[]) => ReactNode }) {
  const uiText = useUiText()
  const { disabled, disconnectTarget, card, document, projectId, canvasId, cardId, savedRevision, modelOutputs, editorOpen, tab, generationTargets } = useCheckCard()
  const linked = useLinkedTargets()
  const resolved = useCardCandidates(projectId, canvasId, cardId, savedRevision, modelOutputs, false)
  const sources = resolved.candidates.filter(item => linked.has(item.source.card_id))
  // 保存期间尚无新连线的候选响应，先使用当前已发布结果或保留整卡入口。
  for (const id of linked.keys()) {
    if (sources.some(output => output.source.card_id === id)) continue
    const type = document.cards?.find(card => card.id === id)?.type
    const modality = type?.endsWith('.image') ? 'image' : type?.endsWith('.video') ? 'video' : 'text'
    const placeholder: CanvasResolvedOutput = {
      source: { canvas_id: canvasId, card_id: id, port_id: modality, position: 0 }, modality, available: false,
    }
    sources.push(...(modelOutputs?.[id]?.length ? modelOutputs[id] : [placeholder]))
  }
  const selected = new Set<string>()
  let general = false
  let allInputs = false
  for (const item of card.acceptance_requirements || []) {
    if (item.enabled === false || !item.content.trim()) continue
    if (tab === 'pre' && item.stage === 'post' || tab === 'post' && item.stage === 'pre') continue
    const refs = item.document?.segments?.flatMap(segment => segment.kind === 'reference' ? [segment.source] : [])
    if (tab === 'pre' || item.stage === 'pre') {
      if (!refs?.length) allInputs = true
      else refs.filter(source => generationTargets.includes(source.card_id)).forEach(source => selected.add(sourceKey(source)))
    } else if (!refs?.length) general = true
    else refs.forEach(source => selected.add(sourceKey(source)))
  }
  const candidates: Candidate[] = []
  const entries = associationSources(document, cardId, sources).map(entry => {
    const output = entry.outputs[0]
    const name = linked.get(output.source.card_id)!
    const label = output.token || name
    const issue = materialCandidateSourceIssue(output, entry.cardType, false, resolved.loading)
    const used = general || (allInputs && generationTargets.includes(output.source.card_id)) || selected.has(sourceKey(output.source))
    const status = uiText(used ? '使用中' : '候选')
    candidates.push({ source: output.source, name, token: label, available: output.available !== false,
      fileId: output.modality === 'image' ? output.file_id : undefined, adopted: used,
      disabledReason: output.available === false ? issue : undefined })
    const description = [uiText('候选'), name, output.token, status, issue].filter(Boolean).join(' · ')
    return { ...entry, label, description, used, issue }
  })
  return <>{linked.size > 0 && <CanvasAssociations entries={entries} sessionKey={`${cardId}:${editorOpen}`} loading={resolved.loading} error={resolved.error}
    renderDetails={({ outputs: [output], issue, used }, { close }) => <>
      <strong>{linked.get(output.source.card_id)} {output.token}</strong>
      <p>{uiText(used ? '使用中' : '候选')}</p>
      {issue && <p>{issue}</p>}
      {output.file_id && output.modality !== 'text' && output.available !== false
        ? <MediaPreview fileId={output.file_id} type={output.modality} />
        : output.text && <CanvasTextPreview text={output.text} label={uiText('来源内容')} lines={6} />}
      {disconnectTarget && <WorkbenchButton variant="quiet" disabled={disabled} onClick={() => {
        close(false)
        disconnectTarget(output.source.card_id)
      }}>{uiText('断开候选连接')}</WorkbenchButton>}
    </>} />}
    {children(candidates)}
  </>
}
