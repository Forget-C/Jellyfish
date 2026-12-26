import type { PlanRead, ScriptConversion } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 只沿采用稿中的明确引用核对。拍摄顺序只筛选受影响位置，来源可以在范围外。 */
export function ShootingContinuity({ script, proof, order, waits, positions, direction }: {
  script: PlanRead['structured_script']
  direction?: PlanRead['direction']
  proof: ScriptConversion
  order: string[]
  waits?: Set<string> | null
  positions: Map<string, string>
}) {
  const t = useUiText()
  const items = new Map(script.scenes.flatMap(scene => scene.items.map(item => [item.id, { scene, item }] as const)))
  const included = (id: string) => order.includes(items.get(id)?.scene.id ?? '')
  const edges = proof.continuity?.filter(edge => included(edge.target)) ?? []
  const status = (id: string) => {
    if (script.recipient_edits?.some(edit => edit.pending.includes(id))) return t('交接未决')
    if (waits?.has(id)) return t('待核对')
  }
  const describe = (id: string) => {
    const entry = items.get(id)
    if (!entry) return t('来源已移出')
    const { scene, item } = entry
    return [status(id), positions.get(id), scene.story_time, scene.narrative_form, item.text].filter(Boolean).join(' · ')
  }
  const roles = new Map([['owns', t('物主')], ['keeps', t('受托者')], ['uses', t('使用者')]])
  const names = new Map(script.scenes.flatMap(scene =>
    scene.participants?.map(p => [p.identity_id, p.name] as const) ?? []))
  const relations = proof.relations?.filter(({ fact, targets }) => roles.has(fact.code) && targets.some(included)) ?? []
  // 不同视点可能重复呈现同一事件，只合并引用同一原始区间的记录。
  const events = new Map<string, { excerpt: string; targets: Set<string> }>()
  for (const { field, target, start, end, excerpt } of proof.links) {
    if (field !== 'event' || !items.has(target)) continue
    const key = start + '-' + end
    const event = events.get(key) ?? { excerpt, targets: new Set<string>() }
    event.targets.add(target)
    events.set(key, event)
  }
  const repeats = Array.from(events.values()).filter(({ targets }) => targets.size > 1 && [...targets].some(included))
  const count = edges.length + relations.length + repeats.length
  if (!count) return null
  // 只展示承接两端实际采用的局部决定。同一位置的情绪、天气等说明只读一次。
  const related = new Set(edges.flatMap(edge => [edge.source, edge.target]))
  const decisions = Array.from(related).filter(id => items.has(id) && included(id)).map(id => ({
    id, text: direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text,
  }))
  return <details>
    <summary style={{ lineHeight: '40px', cursor: 'pointer' }}>{t('场记核对')}</summary>
    <section aria-label={t('剧本承接')}>
      <strong>{t('剧本承接')} · {count}</strong>
      <p>{t('按剧本引用查阅，不需要等待实拍。')}</p>
      {edges.map(({ kind, subject, source, target }, index) => <p key={index}>
        <strong>{t(kind)} · {subject}</strong>
        <br />{describe(source)} → {describe(target)}
        {kind === '持有' && <><br />{t('仅凭持有，物主未知、受托者未知、使用者未知。')}</>}
      </p>)}
      {relations.map(({ fact, targets }, index) => <p key={index}>
        <strong>{roles.get(fact.code)}</strong> · {names.get(fact.source) ?? t('未知')} · {names.get(fact.target) ?? t('未知')}
        <br />{targets.filter(included).map(describe).join(' / ')}
      </p>)}
      {repeats.map(({ excerpt, targets }, index) => <p key={index}>
        {t('同一事件 · {{count}} 次呈现', { count: targets.size })} · {excerpt} · {[...targets].map(id => positions.get(id)).join(' / ')}
      </p>)}
      {decisions.map(({ id, text }) => text && <p key={id}>
        <strong>{t('导演决定')}</strong> · {positions.get(id)} · {text}
      </p>)}
    </section>
  </details>
}
