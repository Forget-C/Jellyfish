import { useState } from 'react'
import { Button, Checkbox, Input, Popconfirm, Space } from 'antd'
import type { ReferenceEvidence, SourceIdentity, SourceReference, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { identityLabel, ReferenceDecision, propagateUncertainty, referenceLabel } from './ReferenceDecision'
import type { AutomaticReading } from './ReferenceReader'

type Props = {
  span?: SourceSpan
  empty: boolean
  raw: string
  identities: SourceIdentity[]
  reading?: AutomaticReading | null
  disabled: boolean
  locate: (span: SourceSpan) => void
  onIdentities: (items: SourceIdentity[], batch?: boolean) => void
}

export function ReviewReferences({ span, empty, raw, identities, reading, disabled, locate, onIdentities }: Props) {
  const t = useUiText()
  const [opened, setOpened] = useState<string[]>([])
  const [checked, setChecked] = useState<string[]>([])
  const [deferred, setDeferred] = useState<string[]>([])
  const text = Array.from(raw)
  const valid = (ref: ReferenceEvidence) => !ref.needs_review && text.slice(ref.start, ref.end).join('') === ref.excerpt
  const mentions = reading?.mentions ?? []
  const candidates = [...identities]
  for (const row of reading?.identity_reading?.identities ?? []) {
    if (valid(row) && !candidates.some(item => item.id === row.id)) {
      const { id, name, start, end, excerpt, attributes } = row
      candidates.push({ id, name, start, end, excerpt, attributes, mentioned_only: false, source: 'manual' })
    }
  }
  for (const mention of mentions) {
    if (!candidates.some(row => row.id === mention.identity_id) && valid(mention)) {
      const { start, end, excerpt, name, identity_id: id } = mention
      candidates.push({ id, start, end, excerpt, name, mentioned_only: false, source: 'manual' })
    }
  }
  const manual = identities.flatMap(identity => (identity.references ?? []).map(ref => ({ identity, ref })))
  const automatic = (reading?.references ?? []).flatMap(({ role, start, end, excerpt, targets, origin, scope, certainty, concealed, excluded, reason, evidence, needs_review }) => {
    // 自动结果额外保留角色、依据组和依赖，仅将人工注解允许的字段写入编辑稿。
    const ref: SourceReference = { start, end, excerpt, targets, origin, scope, certainty, concealed, excluded, reason, needs_review,
      evidence: evidence?.map(({ start, end, excerpt, needs_review }) => ({ start, end, excerpt, needs_review })) }
    const identity = candidates.find(item => item.id === ref.targets?.[0]) ?? candidates[0]
    return identity && !manual.some(row => row.ref.start === ref.start && row.ref.end === ref.end)
      ? [{ identity, ref, role }] : []
  })
  const rows = [...manual, ...automatic].map(row => {
    const { identity, ref } = row
    const targets = ref.targets ?? [identity.id]
    const clues = mentions.filter(m => targets.includes(m.identity_id) || (m.target && targets.includes(m.target)))
      .flatMap(m => m.clues ?? [])
    const stale = !valid(ref) || !valid(identity) || (ref.evidence ?? []).some(item => !valid(item))
      || targets.some(id => !candidates.some(item => id === item.id && valid(item)))
    const status = stale ? '依据失效' : ref.certainty === '有意留白' ? '保持独立'
      : ref.certainty === '未知' || ref.certainty === '多候选' ? '等待人工决定'
      : ref.certainty === '有倾向' ? '未处理' : '已确定'
    const key = JSON.stringify([identity.id, ref.start, ref.end, ref.excerpt])
    const revision = JSON.stringify([identity.id, ref, clues])
    const active = span && [ref, ...(ref.evidence ?? [])].some(item => item.start < span.end && item.end > span.start)
    return { identity, ref, key, revision, stale, status, clues, active, role: 'role' in row ? String(row.role) : '' }
  })
  const priority = ['等待人工决定', '依据失效', '未处理', '保持独立', '已确定']
  const rank = (row: typeof rows[number]) => deferred.includes(row.revision) ? priority.length : row.active ? -1 : priority.indexOf(row.status)
  rows.sort((a, b) => rank(a) - rank(b) || a.ref.start - b.ref.start)
  const selected = rows.filter(row => !row.stale && opened.includes(row.key) && checked.includes(row.revision))
  const update = (refs: SourceReference[], change: Partial<SourceReference> | 'exclude', batch = false) => {
    const patch = (ref: SourceReference, identity: SourceIdentity): Partial<SourceReference> =>
      change === 'exclude' ? {
        targets: [], certainty: '未知', concealed: false, scope: '成员', origin: '人工决定',
        excluded: [...(ref.excluded ?? []), ...(ref.targets ?? [identity.id])],
      } : change
    // 只写入勾选位置实际使用的身份，保留其余提及的自动来源。
    const added = automatic.filter(row => refs.includes(row.ref))
    const needed = new Set(rows.filter(row => refs.includes(row.ref)).flatMap(({ identity, ref }) =>
      [identity.id, ...(patch(ref, identity).targets ?? ref.targets ?? []), ...(patch(ref, identity).excluded ?? ref.excluded ?? [])]))
    onIdentities(propagateUncertainty(candidates.filter(item => identities.includes(item) || needed.has(item.id))
      .map(item => {
        const references = [...(item.references ?? []), ...added.filter(row => row.identity === item).map(row => row.ref)]
        return references.some(ref => refs.includes(ref))
          ? { ...item, references: references.map(ref => refs.includes(ref) ? { ...ref, ...patch(ref, item) } : ref) } : item
      })), batch)
    setChecked([])
  }
  if (!rows.length) return empty ? <p>{t('暂无待核对事项')}</p> : null
  return <>
    <Button disabled={disabled || !selected.length} onClick={() =>
      update(selected.map(row => row.ref), { certainty: '已确定', origin: '人工决定' }, true)}>{t('确认已选位置')}</Button>
    <Button disabled={disabled || !selected.length} onClick={() =>
      update(selected.map(row => row.ref), 'exclude', true)}>{t('排除已选指向')}</Button>
    {rows.map(({ identity, ref, key, revision, stale, status, clues, role, active }) =>
      <section key={key} className="chapter-classification">
        {active && <span>{t('影响当前选段')}</span>}
        <strong>{t(status)} · {t(ref.origin ?? '人工决定')} · {t(ref.scope ?? '成员')}</strong>
        <Button type="link" disabled={!valid(ref)} onClick={() => locate(ref)}>
          {t('第 {{start}}–{{end}} 字', { start: ref.start + 1, end: ref.end })}
        </Button>
        <blockquote>{ref.excerpt} · {referenceLabel({ identity, reference: ref, identities: candidates })}</blockquote>
        {deferred.includes(revision) ? <Button onClick={() => setDeferred(deferred.filter(id => id !== revision))}>
          {t('继续核对')}</Button> : <>
          <Button onClick={() => setOpened([...opened, key])} disabled={opened.includes(key)}>{t('查看依据与反证')}</Button>
          {opened.includes(key) && <>
            <p>{role} {ref.reason}</p>
            {clues.map((clue, index) => <div key={index}>
              <Button type="link" disabled={stale || !valid({ ...clue, excerpt: clue.quote })}
                onClick={() => locate(clue)}>{clue.quote}</Button>
              <p>{t(clue.kind)} · {clue.condition}</p>
            </div>)}
            <Space wrap>{(ref.evidence ?? []).map((citation, index) =>
              <Button key={index} disabled={!valid(citation)} onClick={() => locate(citation)}>{citation.excerpt}</Button>)}</Space>
            <Checkbox disabled={disabled || stale || status === '等待人工决定' || status === '保持独立'}
              checked={checked.includes(revision)} onChange={e => setChecked(e.target.checked
                ? [...checked, revision] : checked.filter(id => id !== revision))}>{t('已核对此处')}</Checkbox>
            <label>{t('仅此处指向')}
              <select aria-label={t('仅此处指向')} value="" disabled={disabled || stale}
                onChange={event => update([ref], { origin: '人工决定', certainty: '已确定',
                  targets: [event.target.value], scope: '成员', concealed: false })}>
                <option value="" disabled>{t('故事身份')}</option>
                {candidates.filter(valid).map(item => <option key={item.id} value={item.id}
                  disabled={ref.excluded?.includes(item.id)}>{identityLabel(item, candidates)}</option>)}
              </select>
            </label>
            <ReferenceDecision identity={identity} reference={ref} identities={candidates.filter(valid)} disabled={disabled || stale}
              update={change => update([ref], change)} />
            <Input aria-label={t('补充解释')} disabled={disabled || stale} maxLength={1000} value={identity.references?.includes(ref) ? ref.reason ?? '' : ''}
              onChange={event => update([ref], { origin: '人工决定', reason: event.target.value })} />
            <Space wrap>
              <Button aria-label={t('暂缓')} onClick={() => {
                setChecked(checked.filter(id => id !== revision))
                setDeferred([...deferred, revision])
              }}>{t('暂缓')}</Button>
              {identity.references?.includes(ref) && <Popconfirm title={t('解除此处保护')}
                description={<>{identity.name} · {ref.excerpt} · {t(ref.origin ?? '人工决定')}
                  <p>{t('仅移除此处的指向、排除和解释，保留身份及其他位置。')}</p></>}
                okText={t('解除此处保护')} cancelText={t('取消')} disabled={disabled || stale}
                onConfirm={() => onIdentities(identities.map(item => item === identity
                  ? { ...item, references: item.references?.filter(other => other !== ref) } : item))}>
                <Button disabled={disabled || stale}>{t('重新开放')}</Button>
              </Popconfirm>}
            </Space>
          </>}
        </>}
      </section>)}
  </>
}
