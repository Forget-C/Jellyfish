import { useContext, useEffect, useRef, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ConfigProvider, theme } from 'antd'
import { UndoOutlined } from '@ant-design/icons'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import { CanvasEditorFooter } from './CanvasCardEditor'
import { useUiText } from '../../../uiText'
import type { AcceptanceCriterionCard, ShotDesignCard } from '../../../services/generated'
import { AcceptanceRequirementsEditor } from './AcceptanceRequirementsEditor'
import { useGraphRules } from './CanvasCatalogContext'
import { DesignNameField } from './DesignNameField'
import { DesignReferenceContext, ReferencedDesignFieldEditor } from './DesignReferenceEditor'
import { DesignScopePopover } from './DesignScopePopover'
import { ShotProductions } from './ShotProductions'
import { designFieldEntries } from './designFieldReferences'
import type { CardRendererProps } from './rendererRegistry'
import './designPresetEditor.css'

const shotFields = ['visible_result', 'narrative_role', 'estimated_duration']

export function DesignCardEditor({ card: raw, document, onChange, disabled, editorOpen, onUndoDesign, onTransferProduction, onLinkShot, requirementNameValidationRequested }: CardRendererProps) {
  const uiText = useUiText()
  const { cardDefinitions } = useGraphRules()
  const card = raw as AcceptanceCriterionCard | ShotDesignCard
  const shot = card.type === 'direction.shot'
  const fields = Object.fromEntries(designFieldEntries(card))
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
    <WorkbenchDialogActions className="design-preset-actions" secondary={<>
      <WorkbenchButton variant="quiet" icon={<UndoOutlined />} disabled={disabled || !onUndoDesign} onClick={onUndoDesign}>{uiText('撤销')}</WorkbenchButton>
      <span role="status" className="design-preset-status">{uiText(disabled ? '只读' : '编辑沿用画布自动保存')}</span>
    </>}>
      {references?.savedRevision !== undefined && <small className="design-preset-revision">revision {references.savedRevision}</small>}
    </WorkbenchDialogActions>
  </ConfigProvider>
  return <div ref={owner} className="design-preset-editor" style={{ '--design-input-font': token.fontFamily } as CSSProperties }>
    <DesignNameField label={uiText(shot ? '镜头名称' : '验收要求名称')} placeholder={shot ? '例如：手部取钥匙特写' : '例如：手部与钥匙清晰可见'}
      value={card.name} disabled={disabled} error={!shot && requirementNameValidationRequested && !card.name?.trim() ? '请先填写验收要求名称' : undefined}
      onChange={name => onChange({ ...card, name })} />
    <div className="design-preset-advanced-heading">
      <h3>{uiText(shot ? '设计参数' : '共享验收要求')}</h3>
      <DesignScopePopover card={card} disabled={disabled} onChange={onChange} editorOpen={editorOpen} />
    </div>
    <section className="design-preset-advanced">
      {shot ? <>
        <div className="design-preset-fields design-preset-fields-compact">
          {shotFields.flatMap(id => definitions.filter(field => field.id === id)).map(({ id, label }) => <ReferencedDesignFieldEditor compact key={id} label={uiText(label)}
            purpose="design" value={fields[id]} onChange={value => onChange({ ...card, [id]: value })} />)}
        </div>
        <ShotProductions onTransfer={onTransferProduction} key={String(editorOpen)} shot={card} document={document} disabled={disabled} onChange={productions => onChange({ ...card, productions })} />
      </> : <AcceptanceRequirementsEditor onLinkShot={onLinkShot} card={card as AcceptanceCriterionCard} document={document} disabled={disabled} onChange={onChange} />}
    </section>
    {references && <div className="design-preset-candidates">{references.renderCandidates()}</div>}
    {footer ? editorOpen && createPortal(actions, footer) : actions}
  </div>
}
