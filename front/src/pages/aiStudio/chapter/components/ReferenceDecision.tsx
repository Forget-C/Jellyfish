import { Checkbox, Space } from 'antd'
import type { SourceIdentity, SourceReference } from '../../../../services/generated'
import { uiText, useUiText } from '../../../../uiText'

type Decision = { identity: SourceIdentity; reference: SourceReference; identities: SourceIdentity[] }

type NamedIdentity = Pick<SourceIdentity, 'id' | 'name' | 'start' | 'end'>

export function identityLabel(row: NamedIdentity, identities: NamedIdentity[]) {
  return identities.some(other => other.id !== row.id && other.name === row.name)
    ? row.name + ' · ' + uiText('第 {{start}}–{{end}} 字', { start: row.start + 1, end: row.end })
    : row.name
}

export function referenceLabel({ identity, reference, identities }: {
  identity?: { id: string }
  reference: SourceReference
  identities: NamedIdentity[]
}) {
  const names = (reference.targets ?? (identity ? [identity.id] : [])).map(id => {
    const row = identities.find(item => item.id === id)
    return row && identityLabel(row, identities)
  })
  const certainty = reference.certainty ?? '已确定'
  const scope = reference.scope ?? '成员'
  return [certainty !== '已确定' && uiText(certainty), scope !== '成员' && uiText(scope),
    reference.concealed && uiText('暂不揭示'), names.join(certainty === '多候选' ? uiText('或') : '、')]
    .filter(Boolean).join('·')
}

export function ReferenceDecision({ identity, reference, identities, disabled, update }: Decision & {
  disabled: boolean
  update: (change: Partial<SourceReference>) => void
}) {
  const t = useUiText()
  const targets = reference.targets ?? [identity.id]
  const excluded = reference.excluded ?? []
  const certainty = reference.certainty ?? '已确定'
  const scope = reference.scope ?? '成员'
  const decide = (change: Partial<SourceReference>) => update({ origin: '人工决定', ...change })
  const setTargets = (next: string[], omit = excluded) => {
    const status = !next.length ? (certainty === '有意留白' ? certainty : '未知') : !targets.length || (certainty === '多候选' && next.length < 2)
      ? '有倾向' : certainty
    decide({ targets: next, excluded: omit, certainty: status, concealed: status === '已确定' && reference.concealed,
      scope: !next.length || (scope === '群体本身' && next.length !== 1) ? '成员' : scope })
  }
  return <>
    <Space wrap>
      <label>{t('判断来源')}
        <select disabled={disabled} value={reference.origin ?? '人工决定'}
          onChange={event => update({ origin: event.target.value as SourceReference['origin'] })}>
          {['人工决定', '原文明示', '模型推断'].map(value => <option key={value} value={value}>{t(value)}</option>)}
        </select>
      </label>
      <label>{t('确定程度')}
        <select aria-label={t('确定程度')} disabled={disabled} value={certainty} onChange={event => {
          const value = event.target.value as SourceReference['certainty']
          const empty = value === '未知' || value === '有意留白'
          decide({ certainty: value, targets: empty ? [] : targets, concealed: false,
            scope: empty || value === '多候选' ? '成员' : scope })
        }}>
          {['已确定', '有倾向', '多候选', '未知', '有意留白'].map(value => <option key={value} value={value}
            disabled={value === '多候选' ? targets.length < 2 : !targets.length && ['已确定', '有倾向'].includes(value)}>
            {t(value)}
          </option>)}
        </select>
      </label>
      <label>{t('指代范围')}
        <select disabled={disabled || !targets.length || certainty === '多候选'} value={scope}
          onChange={event => decide({ scope: event.target.value as SourceReference['scope'] })}>
          {['成员', '群体本身', '部分成员未知'].map(value => <option key={value} value={value}
            disabled={value === '群体本身' && targets.length !== 1}>{t(value)}</option>)}
        </select>
      </label>
      <Checkbox disabled={disabled || certainty !== '已确定'} checked={!!reference.concealed}
        onChange={event => decide({ concealed: event.target.checked })}>{t('暂不揭示')}</Checkbox>
    </Space>
    <details>
      <summary>{referenceLabel({ identity, reference, identities })} · {t('指向与排除')}</summary>
      {identities.map(row => <div key={row.id}>
        <Checkbox disabled={disabled || excluded.includes(row.id)} checked={targets.includes(row.id)}
          onChange={event => setTargets(event.target.checked ? [...targets, row.id] : targets.filter(id => id !== row.id))}>
          {identityLabel(row, identities)}
        </Checkbox>
        <Checkbox disabled={disabled} checked={excluded.includes(row.id)}
          onChange={event => event.target.checked
            ? setTargets(targets.filter(id => id !== row.id), [...excluded, row.id])
            : decide({ excluded: excluded.filter(id => id !== row.id) })}>
          {t('排除{{name}}', { name: identityLabel(row, identities) })}
        </Checkbox>
      </div>)}
    </details>
  </>
}

/** 与保存时相同，引用精确选段的注解在编辑期间也不能越过未决依据。 */
export function propagateUncertainty(items: SourceIdentity[]) {
  const key = ({ start, end, excerpt }: SourceReference) => JSON.stringify([start, end, excerpt])
  const pending: string[] = []
  const dependents = new Map<string, SourceReference[]>()
  const changed = new Set<SourceReference>()
  for (const item of items) {
    for (const ref of item.references ?? []) {
      if ((ref.certainty ?? '已确定') !== '已确定' || ref.scope === '部分成员未知') pending.push(key(ref))
      for (const citation of ref.evidence ?? []) {
        const id = key(citation)
        const list = dependents.get(id) ?? []
        list.push(ref)
        dependents.set(id, list)
      }
    }
  }
  for (const id of pending) {
    for (const ref of dependents.get(id) ?? []) {
      if ((ref.certainty ?? '已确定') === '已确定' && !changed.has(ref)) {
        changed.add(ref)
        pending.push(key(ref))
      }
    }
    dependents.delete(id)
  }
  return items.map(item => item.references?.some(ref => changed.has(ref)) ? {
    ...item, references: item.references.map(ref => changed.has(ref) ? { ...ref, certainty: '有倾向' as const } : ref),
  } : item)
}

/** 批量操作只替换或追加注解。按位置核对被替换的注解，避免回滚无关的后续输入。 */
export function undoReferenceBatch(before: SourceIdentity[], after: SourceIdentity[], current: SourceIdentity[]) {
  const restored = new Map<SourceReference, SourceReference | undefined>()
  const added = new Set<string>()
  const location = (ref: SourceReference) => ref.start + ':' + ref.end
  for (const item of after) {
    const previous = before.find(row => row.id === item.id)
    const latest = current.find(row => row.id === item.id)
    if (!previous && latest === item) added.add(item.id)
    const originals = new Map(previous?.references?.map(ref => [location(ref), ref]))
    for (const ref of item.references ?? []) {
      const original = originals.get(location(ref))
      if (original === ref) continue
      if (!latest?.references?.includes(ref)) return
      restored.set(ref, original)
    }
  }
  const result = current.map(item => {
    if (!item.references?.some(ref => restored.has(ref))) return item
    const references = item.references.flatMap(ref => restored.has(ref) ? restored.get(ref) ?? [] : ref)
    return { ...item, references }
  })
  // 后加的决定可能使用了这次从自动结果带入的身份。
  const needed = new Set(result.flatMap(item => (item.references ?? []).flatMap(ref =>
    [item.id, ...(ref.targets ?? []), ...(ref.excluded ?? [])])))
  return result.filter(item => !added.has(item.id) || needed.has(item.id))
}
