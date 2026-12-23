import type { RoleDraft } from './StoryRoles'
import type { IdentityReading, MentionReading } from './IdentityReading'
import type { EvidenceReading } from './IdentityEvidence'
import { referenceLabel } from './ReferenceDecision'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Modal, Space } from 'antd'
import type { ReferenceEvidence, SourceIdentity, SourceReference } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Target = { identity?: SourceIdentity; reference: SourceReference & { role_id?: string | null; role?: string; explanation_ids?: string[]; candidates?: string[] } }
export type AutomaticReading = EvidenceReading & MentionReading & {
  story_roles?: RoleDraft['groups']
  identity_reading?: IdentityReading
  references?: Target['reference'][]
}

/** 标签用伪元素展示，选择并复制跨注解的正文时只包含原文。 */
export function ReferenceReader({ raw, identities, reading }: { raw: string; identities: SourceIdentity[]; reading?: AutomaticReading | null }) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<Target>()
  const [citation, setCitation] = useState<ReferenceEvidence>()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const back = useRef<HTMLButtonElement>(null)
  const mark = useRef<HTMLElement>(null)
  const text = Array.from(raw)
  const valid = (row: ReferenceEvidence) => !row.needs_review && row.end <= text.length && text.slice(row.start, row.end).join('') === row.excerpt
  useLayoutEffect(() => {
    if (target) back.current?.focus()
    else trigger.current?.focus({ preventScroll: true })
  }, [target])
  useLayoutEffect(() => {
    mark.current?.scrollIntoView({ block: 'center' })
  }, [citation])
  const automatic = (reading?.references ?? []).filter(ref => valid(ref) && (ref.evidence ?? []).every(valid))
  if (!automatic.length && !identities.some(item => item.references?.length)) return null
  const names = [...identities, ...(reading?.identity_reading?.identities ?? []).filter(valid), ...(reading?.mentions ?? []).filter(valid)
    .filter(row => !identities.some(item => item.id === row.identity_id)).map(row => ({ ...row, id: row.identity_id }))]

  function labelFor(link: Target) {
    const label = referenceLabel({ ...link, identities: names })
    const ref = link.reference
    if (ref.certainty !== '已确定' || ref.targets?.length !== 1) return label
    const id = ref.targets[0]
    const roles = reading?.story_roles?.[id]?.roles ?? reading?.identity_reading?.identities.find(row => row.id === id)?.roles
    if (!roles?.length) return label
    const role = roles.find(item => item.id === ref.role_id && valid(item)
      && ref.evidence?.some(quote => item.start <= quote.start && quote.end <= item.end))
    const stage = role && roles.some(other => other.id !== role.id && other.name === role.name)
      ? role.name + ' · ' + role.scope : role?.name
    return label + '·' + (stage ?? uiText('阶段未定'))
  }

  // 在表达末尾插入独立标签，交叠或共用同一处的注解都能分别打开。
  const pieces = []
  let cursor = 0
  if (open) {
    const links: Target[] = identities.flatMap(identity => (identity.references ?? []).filter(ref => valid(ref) && (ref.evidence ?? []).every(valid))
      .map(reference => ({ identity, reference })))
    links.push(...automatic.map(reference => ({ reference })))
    links.sort((a, b) => a.reference.end - b.reference.end)
    for (const link of links) {
      const { reference } = link
      pieces.push(text.slice(cursor, reference.end).join(''))
      cursor = reference.end
      const label = '【' + labelFor(link) + '】'
      pieces.push(<button type="button" key={pieces.length} className="chapter-reference-link"
        aria-label={reference.excerpt + label} data-label={label}
        onClick={event => { trigger.current = event.currentTarget; setTarget(link) }} />)
    }
  }
  const closeDetail = () => { setTarget(undefined); setCitation(undefined) }
  const close = () => target ? closeDetail() : setOpen(false)
  return <>
    <Button onClick={() => setOpen(true)}>{uiText("展开指代注解")}</Button>
    <Modal open={open} title={target ? labelFor(target) : uiText("指代原文")} footer={null}
      onCancel={close} modalRender={node => <div onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        event.stopPropagation()
        close()
      }}>{node}</div>}>
      <section aria-label={uiText("指代原文")} className="chapter-reference-reader" hidden={!!target}>
        {pieces}{text.slice(cursor).join('')}
      </section>
      {target && <div style={{ maxHeight: '60dvh', overflowY: 'auto' }}>
        <Button ref={back} onClick={closeDetail}>{uiText("返回注解")}</Button>
        <blockquote>{target.reference.excerpt}【{labelFor(target)}】</blockquote>
        <Space wrap>
          <span>{uiText('判断来源')} · {uiText(target.reference.origin ?? '人工决定')}</span>
          <span>{uiText('确定程度')} · {uiText(target.reference.certainty ?? '已确定')}</span>
          {identities.filter(row => target.reference.excluded?.includes(row.id)).map(row =>
            <span key={row.id}>{uiText('排除{{name}}', { name: row.name })}</span>)}
        </Space>
        {target.reference.role && <p>{target.reference.role}</p>}
        <p>{target.reference.reason}</p>
        {!!target.reference.candidates?.length && <p>{uiText('候选')} · {target.reference.candidates
          .map(id => names.find(row => row.id === id)?.name ?? id).join('、')}</p>}
        <Space wrap>
          {names.filter(row => (target.reference.targets ?? [target.identity?.id]).includes(row.id)).map(row =>
            <Button key={row.id} disabled={!valid(row)} onClick={() => setCitation(row)}>{row.excerpt}</Button>)}
          {target.reference.evidence?.map((row, index) => <Button key={index} disabled={!valid(row)}
            onClick={() => setCitation(row)}>
            {'purpose' in row && row.purpose === '暂不揭示' && uiText('暂不揭示') + ' · '}
            {uiText("依据 {{index}} {{excerpt}}", { index: index + 1, excerpt: row.excerpt })}
          </Button>)}
        </Space>
        {citation && <div className="chapter-reference-reader" style={{ maxHeight: '30dvh' }}>
          {text.slice(0, citation.start).join('')}<mark ref={mark}>{citation.excerpt}</mark>{text.slice(citation.end).join('')}
        </div>}
      </div>}
    </Modal>
  </>
}
