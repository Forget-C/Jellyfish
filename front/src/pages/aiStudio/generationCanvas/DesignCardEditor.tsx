import { useNavigate } from 'react-router-dom'
import { chapterLocation } from '../directing/chapterNavigation'
import { OpenShotDesign } from './CanvasDesign'
import { ShotBasis } from './ShotBasis'
import { useContext, useEffect, useRef, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ConfigProvider, theme } from 'antd'
import { UndoOutlined } from '@ant-design/icons'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { CanvasEditorFooter } from './CanvasCardEditor'
import { useUiText } from '../../../uiText'
import type { ShotDesignCard } from '../../../services/generated'
import { useGraphRules } from './CanvasCatalogContext'
import { DesignNameField } from './DesignNameField'
import { DesignReferenceContext, ReferencedDesignFieldEditor } from './DesignReferenceEditor'
import { DesignMetadataLine } from './DesignMetadataLine'
import { ShotProductions } from './ShotProductions'
import { ShotParticipants } from './ShotParticipants'
import { ShotPlanning } from './ShotPlanning'
import { ShotArrangements } from './ShotPositions'
import { designFieldEntries } from './designFieldReferences'
import type { CardRendererProps } from './rendererRegistry'
import './designPresetEditor.css'

const shotFields = ['visible_result', 'narrative_role', 'estimated_duration', 'sound']

export function DesignCardEditor({ card: raw, projectId, documentPending, savedRevision, defaultModelId, defaultImageModelId, onCreateProductions, onLocateProduction, modelOutputs, document, onChange, disabled, editorOpen, onUndoDesign, onTransferProduction }: CardRendererProps) {
  const uiText = useUiText()
  const { cardDefinitions } = useGraphRules()
  const card = raw as ShotDesignCard
  const fixed = document.fixed_source
  const basis = fixed?.shot_basis?.[card.id]
  const openDesign = useContext(OpenShotDesign)
  const navigate = useNavigate()
  const fields = Object.fromEntries(designFieldEntries(card))
  const sources = document.storyboard?.origins[card.id]?.sources || []
  const excerpts = [...new Set(sources.map(source => source.excerpt?.trim()).filter(Boolean))]
  const definitions = cardDefinitions['direction.shot'].fields
  const { token } = theme.useToken()
  const references = useContext(DesignReferenceContext)
  const owner = useRef<HTMLDivElement>(null)
  const footer = useContext(CanvasEditorFooter)
  const targetFieldId = references?.targetField?.fieldId
  const targetSegmentId = references?.targetField?.segmentId
  const targetSerial = references?.targetField?.serial
  useEffect(() => {
    if (!targetFieldId || !editorOpen) return
    let frame = 0, attempts = 0, settled = 0, scrolled = false
    const focusField = () => {
      const field = owner.current?.querySelector<HTMLElement>(`[data-design-field="${CSS.escape(targetFieldId)}"]`)
      if (field && !field.closest('[inert]') && field.getClientRects().length) {
        const input = targetSegmentId ? field.querySelector<HTMLElement>(`[data-segment-id="${CSS.escape(targetSegmentId)}"]`) : field.querySelector<HTMLElement>('[role="textbox"]') || field
        if (input) {
          if (!scrolled) { input.scrollIntoView({ block: 'nearest', inline: 'nearest' }); scrolled = true }
          if (!input.isContentEditable && input.tabIndex < 0) input.tabIndex = -1
          if (input.ownerDocument.activeElement === input) settled += 1
          else { input.focus({ preventScroll: true }); settled = 0 }
          if (settled >= 3) return
        }
      }
      if (++attempts < 90) frame = requestAnimationFrame(focusField)
    }
    frame = requestAnimationFrame(focusField)
    return () => cancelAnimationFrame(frame)
  }, [targetFieldId, targetSegmentId, targetSerial, editorOpen])
  const actions = <ConfigProvider componentDisabled={false}>
    <WorkbenchButton variant="quiet" icon={<UndoOutlined />} disabled={disabled || !onUndoDesign} onClick={onUndoDesign}>{uiText('撤销')}</WorkbenchButton>
  </ConfigProvider>
  return <div ref={owner} className="design-preset-editor" style={{ '--design-input-font': token.fontFamily } as CSSProperties }>
    <DesignNameField label={uiText('镜头名称')} placeholder={uiText("例如：手部取钥匙特写")}
      value={card.name} disabled={disabled}
      onChange={name => onChange({ ...card, name })} />
    {card.source_locator?.trim() && <DesignMetadataLine items={[{ label: uiText('卡片原始来源'), text: card.source_locator }]} />}
    {basis && <>
      <div>
        <WorkbenchButton onClick={() => openDesign?.(card.id)}>{uiText('当前画布设计')}</WorkbenchButton>
        {fixed?.shooting_plan_id && <WorkbenchButton variant="quiet" disabled={documentPending}
          onClick={() => navigate(chapterLocation(projectId, fixed.chapter_id) + '&prepare=' + fixed.shooting_plan_id, {
            state: { returnPlan: fixed.shooting_plan_id, designFocus: { part: 'shot', target: basis.shot.id }, sourceCard: card.id },
          })}>
          {uiText('继续完善拍摄方案')}
        </WorkbenchButton>}
      </div>
      <ShotBasis basis={basis} shared={fixed.shared_designs} cards={document.cards} />
    </>}
    {excerpts.length > 0 && <DesignMetadataLine items={[{ label: uiText('来源'), text: excerpts.join(' … ') }]} />}
    <section className="design-preset-advanced">
        <div className="design-preset-fields design-preset-fields-compact">
          {shotFields.flatMap(id => definitions.filter(field => field.id === id)).map(({ id, label }) => <ReferencedDesignFieldEditor compact key={id} label={uiText(label)}
            purpose="design" value={fields[id]} onChange={value => onChange({ ...card, [id]: value })} />)}
        </div>
        <ShotParticipants key={card.id} shot={card} document={document} disabled={disabled} onChange={participants => onChange({ ...card, participants })} />
        <ShotArrangements document={document} shot={card} disabled={disabled} onChange={onChange} onCreate={onCreateProductions}
          planning={(shot, edit, alternative) => <ShotPlanning alternative={alternative} onLocateProduction={onLocateProduction} shot={shot} defaultImageModelId={defaultImageModelId} savedRevision={savedRevision} documentPending={documentPending}
            document={document} defaultModelId={defaultModelId} modelOutputs={modelOutputs} onChange={edit} />} />
        <ShotProductions onLocate={onLocateProduction} onTransfer={onTransferProduction} key={String(editorOpen)} shot={card} document={document} disabled={disabled} onChange={productions => onChange({ ...card, productions })} />
    </section>
    {references && <div className="design-preset-candidates">{references.renderCandidates()}</div>}
    {footer ? editorOpen && createPortal(actions, footer) : actions}
  </div>
}
